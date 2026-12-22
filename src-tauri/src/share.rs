//! Wi-Fi sharing for any phone (iPhone included): a small web page served on
//! the local network. The phone scans a QR code, the PC user approves it once,
//! then files and text move both ways through the phone's browser.
//!
//! Security: private-network clients only, a per-run pairing code in the QR,
//! one approval per phone (remembered as a hash), a session key on every
//! request (header or query), and the PC only ever serves files the user
//! explicitly offered.

use std::collections::HashMap;
use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{ConnectInfo, Path as AxPath, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::sync::broadcast;
use tower_http::services::ServeFile;

use crate::settings::KnownPhone;
use crate::AppState;

const PAGE_HTML: &str = include_str!("../phone/index.html");
const PAGE_JS: &str = include_str!("../phone/app.js");
const PAGE_CSS: &str = include_str!("../phone/style.css");
const PAGE_ICON: &str = include_str!("../phone/icon.svg");
/// Longest text a phone may send; longer ones are cut.
const MAX_TEXT_CHARS: usize = 20_000;
const PAGE_MANIFEST: &str = include_str!("../phone/manifest.webmanifest");
const TOUCH_ICON: &[u8] = include_bytes!("../phone/apple-touch-icon.png");
const ICON_512: &[u8] = include_bytes!("../phone/icon-512.png");
const FONT_LATIN: &[u8] = include_bytes!("../phone/geist-latin.woff2");
const FONT_LATIN_EXT: &[u8] = include_bytes!("../phone/geist-latin-ext.woff2");

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Phone {
    pub id: String,
    pub name: String,
    pub approved: bool,
    pub online: bool,
    pub ip: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub id: String,
    pub name: String,
    pub size: u64,
    #[serde(skip)]
    pub path: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextItem {
    pub id: String,
    /// "pc" or a phone id
    pub from: String,
    pub text: String,
    pub at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareInfo {
    pub running: bool,
    pub port: u16,
    /// Short code for typing the address by hand (also inside the QR link).
    pub code: String,
    pub urls: Vec<String>,
    pub pair_url: Option<String>,
    pub error: Option<String>,
}

struct Client {
    phone: Phone,
    last_seen: Instant,
}

#[derive(Default)]
struct Inner {
    pair_code: String,
    port: u16,
    /// Wrong codes per address, to stop guessing.
    misses: HashMap<IpAddr, (u32, Instant)>,
    ips: Vec<IpAddr>,
    error: Option<String>,
    /// by session key
    clients: HashMap<String, Client>,
    offers: Vec<Offer>,
    texts: Vec<TextItem>,
}

pub struct Share {
    app: AppHandle,
    inner: Mutex<Inner>,
    events: broadcast::Sender<(String, String)>,
}

/// Is this address on a home/office network (or this PC)?
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.is_private() || v4.is_loopback() || v4.is_link_local();
            }
            v6.is_loopback()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
        }
    }
}

/// LAN addresses of this PC, best first (the one used for the default route).
pub fn lan_ips() -> Vec<IpAddr> {
    let mut ips = Vec::new();
    if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
        // No packet is sent; this only asks Windows which interface it would use.
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                if is_private(addr.ip()) && !addr.ip().is_loopback() {
                    ips.push(addr.ip());
                }
            }
        }
    }
    if let Ok(ifs) = if_addrs::get_if_addrs() {
        for i in ifs {
            let ip = i.ip();
            let name = i.name.to_lowercase();
            let virtual_if = [
                "vethernet",
                "virtualbox",
                "vmware",
                "hyper-v",
                "wsl",
                "docker",
                "loopback",
            ]
            .iter()
            .any(|v| name.contains(v));
            if ip.is_ipv4()
                && is_private(ip)
                && !ip.is_loopback()
                && !virtual_if
                && !ips.contains(&ip)
            {
                ips.push(ip);
            }
        }
    }
    ips
}

/// 6 characters, no look-alikes (0/O, 1/I/L): easy to read off the screen.
fn pair_code() -> String {
    use rand::RngExt;
    const CHARS: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let mut rng = rand::rng();
    (0..6)
        .map(|_| CHARS[rng.random_range(0..CHARS.len())] as char)
        .collect()
}

const MAX_MISSES: u32 = 8;

fn hash_key(key: &str) -> String {
    use sha2::{Digest, Sha256};
    let d = Sha256::digest(key.as_bytes());
    d.iter().map(|b| format!("{b:02x}")).collect()
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl Share {
    pub fn new(app: AppHandle) -> Arc<Self> {
        let (events, _) = broadcast::channel(64);
        Arc::new(Self {
            app,
            inner: Mutex::new(Inner {
                pair_code: pair_code(),
                ..Default::default()
            }),
            events,
        })
    }

    pub fn info(&self) -> ShareInfo {
        let inner = self.inner.lock().unwrap();
        let urls: Vec<String> = inner
            .ips
            .iter()
            .map(|ip| format!("http://{ip}:{}/", inner.port))
            .collect();
        ShareInfo {
            running: inner.port != 0,
            port: inner.port,
            pair_url: urls.first().map(|u| format!("{u}#k={}", inner.pair_code)),
            code: inner.pair_code.clone(),
            urls,
            error: inner.error.clone(),
        }
    }

    pub fn refresh_ips(&self) {
        self.inner.lock().unwrap().ips = lan_ips();
    }

    pub fn new_pair_code(&self) {
        self.inner.lock().unwrap().pair_code = pair_code();
    }

    pub fn phones(&self) -> Vec<Phone> {
        let inner = self.inner.lock().unwrap();
        let mut v: Vec<Phone> = inner
            .clients
            .values()
            .map(|c| {
                let mut p = c.phone.clone();
                p.online = c.last_seen.elapsed() < Duration::from_secs(40);
                p
            })
            .collect();
        v.sort_by(|a, b| a.name.cmp(&b.name));
        v
    }

    pub fn texts(&self) -> Vec<TextItem> {
        self.inner.lock().unwrap().texts.clone()
    }

    pub fn offers(&self) -> Vec<Offer> {
        self.inner.lock().unwrap().offers.clone()
    }

    fn notify_ui(&self) {
        let _ = self.app.emit("share-phones", self.phones());
    }

    fn broadcast(&self, event: &str, data: String) {
        let _ = self.events.send((event.to_string(), data));
    }

    /// PC user answered a connection request.
    pub fn decide(&self, state: &AppState, phone_id: &str, allow: bool) {
        let mut remember = None;
        {
            let mut inner = self.inner.lock().unwrap();
            let key = inner
                .clients
                .iter()
                .find(|(_, c)| c.phone.id == phone_id)
                .map(|(k, _)| k.clone());
            if let Some(key) = key {
                if allow {
                    if let Some(c) = inner.clients.get_mut(&key) {
                        c.phone.approved = true;
                        remember = Some(KnownPhone {
                            id: c.phone.id.clone(),
                            key_hash: hash_key(&key),
                            name: c.phone.name.clone(),
                            added: now_ms(),
                        });
                    }
                } else {
                    inner.clients.remove(&key);
                }
                self.broadcast(
                    if allow { "approved" } else { "denied" },
                    serde_json::json!({ "phone": phone_id }).to_string(),
                );
            }
        }
        if let Some(phone) = remember {
            let mut s = state.settings.lock().unwrap();
            s.phones.retain(|p| p.id != phone.id);
            s.phones.push(phone);
            let _ = s.save(&self.app);
        }
        self.notify_ui();
    }

    pub fn forget(&self, state: &AppState, phone_id: &str) {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.clients.retain(|_, c| c.phone.id != phone_id);
        }
        self.broadcast(
            "revoked",
            serde_json::json!({ "phone": phone_id }).to_string(),
        );
        let mut s = state.settings.lock().unwrap();
        s.phones.retain(|p| p.id != phone_id);
        let _ = s.save(&self.app);
        drop(s);
        self.notify_ui();
    }

    pub fn offer(&self, paths: Vec<PathBuf>) -> Vec<Offer> {
        let mut inner = self.inner.lock().unwrap();
        for path in paths {
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if !meta.is_file() || inner.offers.iter().any(|o| o.path == path) {
                continue;
            }
            inner.offers.insert(
                0,
                Offer {
                    id: crate::random_token(8),
                    name: path
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                    size: meta.len(),
                    path,
                },
            );
        }
        let offers = inner.offers.clone();
        drop(inner);
        self.broadcast("offers", serde_json::to_string(&offers).unwrap_or_default());
        let _ = self.app.emit("share-offers", &offers);
        offers
    }

    pub fn unoffer(&self, id: &str) -> Vec<Offer> {
        let mut inner = self.inner.lock().unwrap();
        inner.offers.retain(|o| o.id != id);
        let offers = inner.offers.clone();
        drop(inner);
        self.broadcast("offers", serde_json::to_string(&offers).unwrap_or_default());
        let _ = self.app.emit("share-offers", &offers);
        offers
    }

    pub fn add_text(&self, from: &str, text: &str) -> TextItem {
        let item = TextItem {
            id: crate::random_token(8),
            from: from.to_string(),
            text: text.chars().take(100_000).collect(),
            at: now_ms(),
        };
        let mut inner = self.inner.lock().unwrap();
        inner.texts.insert(0, item.clone());
        inner.texts.truncate(100);
        drop(inner);
        self.broadcast("text", serde_json::to_string(&item).unwrap_or_default());
        let _ = self.app.emit("share-text", &item);
        item
    }

    pub fn clear_texts(&self) {
        self.inner.lock().unwrap().texts.clear();
        self.broadcast("texts-cleared", "{}".into());
    }

    fn client_for(&self, key: &str) -> Option<Phone> {
        let mut inner = self.inner.lock().unwrap();
        let c = inner.clients.get_mut(key)?;
        c.last_seen = Instant::now();
        Some(c.phone.clone())
    }
}

/// Starts (or restarts) the server on the configured port; falls back to a
/// free port if it is taken.
pub async fn start(state: Arc<AppState>) {
    let share = state.share.clone();
    let port = state.settings.lock().unwrap().share_port;
    let listener = match tokio::net::TcpListener::bind(("0.0.0.0", port)).await {
        Ok(l) => Ok(l),
        Err(_) => tokio::net::TcpListener::bind(("0.0.0.0", 0)).await,
    };
    let listener = match listener {
        Ok(l) => l,
        Err(e) => {
            share.inner.lock().unwrap().error = Some(e.to_string());
            return;
        }
    };
    {
        let mut inner = share.inner.lock().unwrap();
        inner.port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        inner.ips = lan_ips();
        inner.error = None;
    }
    let router = Router::new()
        .route("/", get(page))
        .route("/app.js", get(page_js))
        .route("/style.css", get(page_css))
        .route("/icon.svg", get(page_icon))
        .route("/manifest.webmanifest", get(page_manifest))
        .route(
            "/apple-touch-icon.png",
            get(|| async { binary("image/png", TOUCH_ICON) }),
        )
        .route(
            "/icon-512.png",
            get(|| async { binary("image/png", ICON_512) }),
        )
        .route(
            "/geist-latin.woff2",
            get(|| async { binary("font/woff2", FONT_LATIN) }),
        )
        .route(
            "/geist-latin-ext.woff2",
            get(|| async { binary("font/woff2", FONT_LATIN_EXT) }),
        )
        .route("/api/hello", post(hello))
        .route("/api/events", get(events))
        .route("/api/text", post(text))
        .route("/api/upload", post(upload))
        .route("/api/offers/{id}", get(download))
        .layer(middleware::from_fn(private_only))
        .with_state(state.clone());
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
    });
}

async fn private_only(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    if !is_private(addr.ip()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(
        "X-Content-Type-Options",
        HeaderValue::from_static("nosniff"),
    );
    h.insert("Referrer-Policy", HeaderValue::from_static("no-referrer"));
    h.insert("X-Frame-Options", HeaderValue::from_static("DENY"));
    res
}

fn asset(ct: &'static str, body: &'static str) -> Response {
    (
        [
            (header::CONTENT_TYPE, ct),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        body,
    )
        .into_response()
}

async fn page() -> Response {
    let mut r = asset("text/html; charset=utf-8", PAGE_HTML);
    r.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; \
             connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; \
             form-action 'none'; frame-ancestors 'none'",
        ),
    );
    r
}
async fn page_js() -> Response {
    asset("text/javascript; charset=utf-8", PAGE_JS)
}
async fn page_css() -> Response {
    asset("text/css; charset=utf-8", PAGE_CSS)
}
async fn page_icon() -> Response {
    asset("image/svg+xml", PAGE_ICON)
}
async fn page_manifest() -> Response {
    asset("application/manifest+json", PAGE_MANIFEST)
}

/// Icons and fonts never change within a version.
fn binary(ct: &'static str, body: &'static [u8]) -> Response {
    (
        [
            (header::CONTENT_TYPE, ct),
            (header::CACHE_CONTROL, "public, max-age=86400"),
        ],
        body,
    )
        .into_response()
}

fn session_key(headers: &HeaderMap, query: Option<&str>) -> Option<String> {
    headers
        .get("x-kopru-key")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .or_else(|| query.map(str::to_string))
        .filter(|k| k.len() >= 16 && k.len() <= 64)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HelloReq {
    #[serde(default)]
    pair: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    name: String,
}

#[derive(Serialize)]
struct HelloRes {
    status: &'static str,
    key: String,
    phone: String,
}

async fn hello(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(req): Json<HelloReq>,
) -> Response {
    let share = &state.share;
    let name: String = req
        .name
        .chars()
        .filter(|c| !c.is_control())
        .take(40)
        .collect();
    let name = if name.trim().is_empty() {
        "Telefon".to_string()
    } else {
        name.trim().to_string()
    };

    // 1. A key this PC already knows: an approved phone coming back.
    if req.key.len() >= 16 {
        if let Some(phone) = share.client_for(&req.key) {
            return Json(HelloRes {
                status: if phone.approved { "ok" } else { "pending" },
                key: req.key,
                phone: phone.id,
            })
            .into_response();
        }
        let known = state
            .settings
            .lock()
            .unwrap()
            .phones
            .iter()
            .find(|p| p.key_hash == hash_key(&req.key))
            .cloned();
        if let Some(known) = known {
            let phone = Phone {
                id: known.id.clone(),
                name: known.name,
                approved: true,
                online: true,
                ip: addr.ip().to_string(),
            };
            share.inner.lock().unwrap().clients.insert(
                req.key.clone(),
                Client {
                    phone,
                    last_seen: Instant::now(),
                },
            );
            share.notify_ui();
            return Json(HelloRes {
                status: "ok",
                key: req.key,
                phone: known.id,
            })
            .into_response();
        }
    }

    // 2. A new phone with the pairing code (from the QR or typed by hand).
    let pair_ok = {
        let mut inner = share.inner.lock().unwrap();
        let ip = addr.ip();
        let blocked = inner
            .misses
            .get(&ip)
            .is_some_and(|(n, at)| *n >= MAX_MISSES && at.elapsed() < Duration::from_secs(600));
        if blocked {
            return (StatusCode::TOO_MANY_REQUESTS, "too many attempts").into_response();
        }
        let ok = !req.pair.is_empty() && req.pair.trim().eq_ignore_ascii_case(&inner.pair_code);
        if !ok && !req.pair.is_empty() {
            let entry = inner.misses.entry(ip).or_insert((0, Instant::now()));
            if entry.1.elapsed() > Duration::from_secs(600) {
                *entry = (0, Instant::now());
            }
            entry.0 += 1;
        }
        ok
    };
    if !pair_ok {
        return (
            StatusCode::FORBIDDEN,
            Json(HelloRes {
                status: "denied",
                key: String::new(),
                phone: String::new(),
            }),
        )
            .into_response();
    }
    let key = crate::random_token(24);
    let auto = state.settings.lock().unwrap().share_auto_accept;
    let phone = Phone {
        id: crate::random_token(6),
        name,
        approved: false,
        online: true,
        ip: addr.ip().to_string(),
    };
    {
        let mut inner = share.inner.lock().unwrap();
        // Drop stale unapproved requests so the list stays clean.
        inner
            .clients
            .retain(|_, c| c.phone.approved || c.last_seen.elapsed() < Duration::from_secs(300));
        inner.clients.insert(
            key.clone(),
            Client {
                phone: phone.clone(),
                last_seen: Instant::now(),
            },
        );
    }
    if auto {
        share.decide(&state, &phone.id, true);
    } else {
        let _ = share.app.emit("share-request", &phone);
        share.notify_ui();
    }
    Json(HelloRes {
        status: if auto { "ok" } else { "pending" },
        key,
        phone: phone.id,
    })
    .into_response()
}

#[derive(Deserialize)]
struct KeyQ {
    k: Option<String>,
}

fn authed(state: &AppState, headers: &HeaderMap, q: &KeyQ) -> Result<(String, Phone), StatusCode> {
    let key = session_key(headers, q.k.as_deref()).ok_or(StatusCode::UNAUTHORIZED)?;
    match state.share.client_for(&key) {
        Some(p) if p.approved => Ok((key, p)),
        Some(_) => Err(StatusCode::FORBIDDEN),
        None => Err(StatusCode::UNAUTHORIZED),
    }
}

/// Server-sent events: approval, texts and offered files, live.
async fn events(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<KeyQ>,
) -> Response {
    let Some(key) = session_key(&headers, q.k.as_deref()) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let Some(phone) = state.share.client_for(&key) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let share = state.share.clone();
    share.notify_ui();
    let initial = serde_json::json!({
        "approved": phone.approved,
        "phone": phone.id,
        "offers": share.offers(),
        "texts": share.texts(),
        "pcName": pc_name(),
    });
    let mut rx = share.events.subscribe();
    let my_id = phone.id.clone();
    let (tx, out) = tokio::sync::mpsc::channel::<Event>(16);
    tokio::spawn(async move {
        if tx
            .send(Event::default().event("hello").data(initial.to_string()))
            .await
            .is_err()
        {
            return;
        }
        loop {
            let next = tokio::select! {
                _ = tx.closed() => break,
                r = tokio::time::timeout(Duration::from_secs(15), rx.recv()) => r,
            };
            match next {
                Ok(Ok((event, data))) => {
                    // Approval and revocation only concern their own phone.
                    if matches!(event.as_str(), "approved" | "denied" | "revoked")
                        && !data.contains(&format!("\"{my_id}\""))
                    {
                        continue;
                    }
                    let gone = share.client_for(&key).is_none();
                    if tx
                        .send(Event::default().event(event).data(data))
                        .await
                        .is_err()
                        || gone
                    {
                        break;
                    }
                }
                Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
                Ok(Err(_)) => break,
                // Quiet period: keeps "online" fresh while the page is open.
                Err(_) => {
                    if share.client_for(&key).is_none() {
                        break;
                    }
                }
            }
        }
    });
    let mut out = out;
    let stream =
        futures_util::stream::poll_fn(move |cx| out.poll_recv(cx)).map(Ok::<_, Infallible>);
    Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(10)))
        .into_response()
}

pub fn pc_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".into())
}

#[derive(Deserialize)]
struct TextReq {
    text: String,
}

async fn text(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<KeyQ>,
    Json(req): Json<TextReq>,
) -> Response {
    let (_, phone) = match authed(&state, &headers, &q) {
        Ok(v) => v,
        Err(code) => return code.into_response(),
    };
    if req.text.trim().is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    // A text, not a file: keep the 100 kept texts small.
    let text: String = req.text.chars().take(MAX_TEXT_CHARS).collect();
    state.share.add_text(&phone.id, &text);
    StatusCode::NO_CONTENT.into_response()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Received {
    pub id: String,
    pub phone: String,
    pub phone_name: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub done: u64,
    /// "running" | "done" | "error"
    pub state: String,
}

#[derive(Deserialize)]
struct UploadQ {
    k: Option<String>,
    name: String,
    #[serde(default)]
    size: u64,
}

async fn upload(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<UploadQ>,
    body: Body,
) -> Response {
    let (_, phone) = match authed(&state, &headers, &KeyQ { k: q.k.clone() }) {
        Ok(v) => v,
        Err(code) => return code.into_response(),
    };
    let dir = state.save_dir();
    if let Err(e) = tokio::fs::create_dir_all(&dir).await {
        return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response();
    }
    let raw = q
        .name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("dosya")
        .to_string();
    let name = crate::files::windows_name(&raw);
    let path = crate::files::free_local(&dir, &name);
    let part = path.with_file_name(format!(
        "{}.kopru-part",
        path.file_name().unwrap_or_default().to_string_lossy()
    ));
    let mut item = Received {
        id: crate::random_token(8),
        phone: phone.id.clone(),
        phone_name: phone.name.clone(),
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or(name),
        path: path.to_string_lossy().into_owned(),
        size: q.size,
        done: 0,
        state: "running".into(),
    };
    let app = state.share.app.clone();
    let _ = app.emit("share-received", &item);

    let Ok(file) = tokio::fs::File::create(&part).await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let mut w = tokio::io::BufWriter::with_capacity(512 * 1024, file);
    let mut stream = body.into_data_stream();
    let mut last = Instant::now();
    let mut failed = None;
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(c) => {
                if let Err(e) = w.write_all(&c).await {
                    failed = Some(e.to_string());
                    break;
                }
                item.done += c.len() as u64;
                if last.elapsed() > Duration::from_millis(150) {
                    last = Instant::now();
                    let _ = app.emit("share-received", &item);
                }
            }
            Err(e) => {
                failed = Some(e.to_string());
                break;
            }
        }
    }
    if failed.is_none() {
        if let Err(e) = w.flush().await {
            failed = Some(e.to_string());
        }
    }
    drop(w);
    if failed.is_none() && q.size > 0 && item.done != q.size {
        failed = Some("incomplete upload".into());
    }
    if let Some(e) = failed {
        let _ = tokio::fs::remove_file(&part).await;
        item.state = "error".into();
        let _ = app.emit("share-received", &item);
        return (StatusCode::BAD_REQUEST, e).into_response();
    }
    if let Err(e) = tokio::fs::rename(&part, &path).await {
        item.state = "error".into();
        let _ = app.emit("share-received", &item);
        return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response();
    }
    crate::files::mark_from_phone(&path);
    item.state = "done".into();
    let _ = app.emit("share-received", &item);
    StatusCode::NO_CONTENT.into_response()
}

async fn download(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<KeyQ>,
    AxPath(id): AxPath<String>,
    req: Request,
) -> Response {
    if let Err(code) = authed(&state, &headers, &q) {
        return code.into_response();
    }
    let Some(offer) = state.share.offers().into_iter().find(|o| o.id == id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(res) = tower::ServiceExt::oneshot(ServeFile::new(&offer.path), req).await;
    let mut res = res.map(Body::new);
    let encoded =
        percent_encoding::utf8_percent_encode(&offer.name, percent_encoding::NON_ALPHANUMERIC);
    let ascii: String = offer
        .name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || ".-_ ".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    if let Ok(v) = HeaderValue::from_str(&format!(
        "attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}"
    )) {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_ranges() {
        for ip in [
            "192.168.1.5",
            "10.0.0.2",
            "172.16.4.4",
            "127.0.0.1",
            "169.254.1.1",
        ] {
            assert!(is_private(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "100.64.0.1", "172.32.0.1"] {
            assert!(!is_private(ip.parse().unwrap()), "{ip}");
        }
        assert!(is_private("::ffff:192.168.1.9".parse().unwrap()));
        assert!(is_private("fe80::1".parse().unwrap()));
        assert!(!is_private("2001:db8::1".parse().unwrap()));
    }

    #[test]
    fn pair_codes_are_short_and_readable() {
        for _ in 0..200 {
            let c = pair_code();
            assert_eq!(c.len(), 6);
            assert!(c
                .chars()
                .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit()));
            assert!(!c.contains(['0', 'O', '1', 'I', 'L']));
        }
    }

    #[test]
    fn key_hash_is_stable() {
        assert_eq!(hash_key("abc").len(), 64);
        assert_eq!(hash_key("abc"), hash_key("abc"));
        assert_ne!(hash_key("abc"), hash_key("abd"));
    }
}
