//! Loopback-only HTTP/WebSocket server between the Rust side and Köprü's own
//! window: the mirror stream (binary WebSocket), gallery thumbnails, phone
//! files for preview, and screen recordings being saved. Every request needs
//! the random per-run token.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxPath, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::io::AsyncWriteExt;
use tokio_util::io::ReaderStream;
use tokio_util::sync::CancellationToken;
use tower_http::services::ServeFile;

use crate::adb::sync::SyncConn;
use crate::files::{base_name, mime_of};
use crate::mirror::{Out, Session};
use crate::{thumbs, AppState};

#[derive(Clone)]
pub struct BridgeInfo {
    pub port: u16,
    pub token: String,
}

/// Recent screen thumbnails per phone: when taken, JPEG bytes.
type ScreenCache = Arc<Mutex<HashMap<String, (std::time::Instant, Vec<u8>)>>>;

#[derive(Clone)]
struct Ctx {
    app: Arc<AppState>,
    token: String,
    recordings: Arc<Mutex<HashMap<String, PathBuf>>>,
    /// Recent screen thumbnails per phone (home page cards).
    screens: ScreenCache,
    screen_slots: Arc<tokio::sync::Semaphore>,
}

#[derive(Deserialize)]
struct TokenQ {
    t: Option<String>,
}

async fn auth(State(ctx): State<Ctx>, q: Query<TokenQ>, req: Request, next: Next) -> Response {
    if q.t.as_deref() != Some(ctx.token.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    // Only Köprü's own window may open the stream or post recordings. The
    // window's origin differs from 127.0.0.1, so it also needs CORS headers.
    let origin = req.headers().get(header::ORIGIN).cloned();
    if let Some(origin) = &origin {
        let ok = matches!(
            origin.to_str().unwrap_or(""),
            "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
        ) || (cfg!(debug_assertions) && origin == "http://localhost:1430");
        if !ok {
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    let preflight = req.method() == axum::http::Method::OPTIONS;
    let mut res = if preflight {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(req).await
    };
    if let Some(origin) = origin {
        let h = res.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        h.insert(header::VARY, HeaderValue::from_static("Origin"));
        if preflight {
            h.insert(
                header::ACCESS_CONTROL_ALLOW_METHODS,
                HeaderValue::from_static("GET, POST"),
            );
            h.insert(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                HeaderValue::from_static("content-type"),
            );
            h.insert(
                header::ACCESS_CONTROL_MAX_AGE,
                HeaderValue::from_static("600"),
            );
        }
    }
    res
}

pub async fn start(app: Arc<AppState>) -> Result<BridgeInfo, String> {
    let token = crate::random_token(24);
    let ctx = Ctx {
        app,
        token: token.clone(),
        recordings: Arc::default(),
        screens: Arc::default(),
        screen_slots: Arc::new(tokio::sync::Semaphore::new(2)),
    };
    let router = Router::new()
        .route("/mirror/{id}", get(mirror_ws))
        .route("/thumb", get(thumb))
        .route("/file", get(file))
        .route("/local/{name}", get(local_file))
        .route("/rec", post(recording))
        .route("/screen", get(screen))
        .route("/snap", post(snap))
        .route("/received", get(received))
        .layer(middleware::from_fn_with_state(ctx.clone(), auth))
        .with_state(ctx);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok(BridgeInfo { port, token })
}

// ---------------------------------------------------------------- mirror

async fn mirror_ws(
    State(ctx): State<Ctx>,
    AxPath(id): AxPath<String>,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(session) = ctx.app.mirrors.get(&id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let clipboard = ctx.app.clipboard.clone();
    ws.max_message_size(1 << 20)
        .on_upgrade(move |socket| pump(socket, session, clipboard))
}

async fn pump(
    socket: WebSocket,
    session: Arc<Session>,
    clipboard: Arc<crate::clipboard::ClipboardSync>,
) {
    let Some(mut rx) = session.out_rx.lock().await.take() else {
        return;
    };
    let (mut sink, mut stream) = socket.split();
    let to_ui = async {
        while let Some(m) = rx.recv().await {
            let msg = match m {
                Out::Bin(b) => Message::Binary(b.into()),
                Out::Text(t) => Message::Text(t.into()),
            };
            if sink.send(msg).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    };
    let from_ui = async {
        while let Some(Ok(msg)) = stream.next().await {
            match msg {
                Message::Binary(b) if Session::valid_control(&b) => {
                    if b[0] == 8 {
                        clipboard.expect_copy();
                    }
                    if session.ctrl.send(b.to_vec()).await.is_err() {
                        break;
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    };
    tokio::select! {
        _ = to_ui => {}
        _ = from_ui => {}
    }
    // The window closed the stream: stop mirroring.
    session.cancel.cancel();
}

// ---------------------------------------------------------------- files

#[derive(Deserialize)]
struct FileQ {
    d: String,
    p: String,
    #[serde(default)]
    s: u64,
    #[serde(default)]
    m: i64,
}

async fn thumb(State(ctx): State<Ctx>, Query(q): Query<FileQ>) -> Response {
    let cache = thumbs::cache_file(&ctx.app.cache_dir.join("thumbs"), &q.d, &q.p, q.s, q.m);
    let cached = tokio::fs::read(&cache).await.ok();
    let bytes = match cached {
        Some(b) => Ok(b),
        None => {
            let Ok(caps) = ctx.app.devices.caps(&q.d).await else {
                return StatusCode::NOT_FOUND.into_response();
            };
            // A few at a time: the phone link is shared with everything else.
            let _permit = ctx.app.thumb_slots.acquire().await;
            thumbs::thumbnail(&q.d, caps, &q.p, q.s, &cache).await
        }
    };
    match bytes {
        Ok(b) => (
            [
                (header::CONTENT_TYPE, "image/jpeg"),
                (header::CACHE_CONTROL, "private, max-age=86400"),
            ],
            b,
        )
            .into_response(),
        Err(_) => StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response(),
    }
}

/// Streams a phone file (image previews, text files).
async fn file(State(ctx): State<Ctx>, Query(q): Query<FileQ>) -> Response {
    let Ok(caps) = ctx.app.devices.caps(&q.d).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(mut s) = SyncConn::open(&q.d, caps.sync_v2).await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let size = match s.stat(&q.p).await {
        Ok(Some(st)) if !st.is_dir() => st.size,
        _ => return StatusCode::NOT_FOUND.into_response(),
    };
    let (mut w, r) = tokio::io::duplex(256 * 1024);
    let path = q.p.clone();
    tauri::async_runtime::spawn(async move {
        let _ = s
            .recv(&path, &mut w, |_| {}, &CancellationToken::new())
            .await;
        let _ = w.shutdown().await;
    });
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(mime_of(base_name(&q.p))),
    );
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(size));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    (headers, Body::from_stream(ReaderStream::new(r))).into_response()
}

/// Serves a temporary PC copy (videos need seeking, i.e. range requests).
async fn local_file(
    State(ctx): State<Ctx>,
    AxPath(name): AxPath<String>,
    req: Request,
) -> Response {
    if name.contains(['/', '\\']) || name.contains("..") {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let path = ctx.app.cache_dir.join("open").join(&name);
    match tower::ServiceExt::oneshot(ServeFile::new(path), req).await {
        Ok(r) => r.map(Body::new),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

// ---------------------------------------------------------------- recordings

#[derive(Deserialize)]
struct RecQ {
    op: String,
    #[serde(default)]
    id: String,
    #[serde(default)]
    ext: String,
}

async fn recording(State(ctx): State<Ctx>, Query(q): Query<RecQ>, body: Body) -> Response {
    match q.op.as_str() {
        "start" => {
            let ext = if q.ext == "webm" { "webm" } else { "mp4" };
            let dir = ctx.app.videos_dir();
            if let Err(e) = std::fs::create_dir_all(&dir) {
                return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response();
            }
            let name = format!("Köprü kayıt {}.{ext}", crate::stamp());
            let path = crate::files::free_local(&dir, &name);
            if let Err(e) = std::fs::File::create(&path) {
                return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response();
            }
            let id = crate::random_token(8);
            ctx.recordings.lock().unwrap().insert(id.clone(), path);
            id.into_response()
        }
        "chunk" => {
            let Some(path) = ctx.recordings.lock().unwrap().get(&q.id).cloned() else {
                return StatusCode::NOT_FOUND.into_response();
            };
            let Ok(mut f) = tokio::fs::OpenOptions::new().append(true).open(&path).await else {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            };
            let mut stream = body.into_data_stream();
            while let Some(Ok(chunk)) = stream.next().await {
                if f.write_all(&chunk).await.is_err() {
                    return StatusCode::INSUFFICIENT_STORAGE.into_response();
                }
            }
            StatusCode::NO_CONTENT.into_response()
        }
        "abort" => {
            if let Some(path) = ctx.recordings.lock().unwrap().remove(&q.id) {
                let _ = std::fs::remove_file(path);
            }
            StatusCode::NO_CONTENT.into_response()
        }
        "finish" => match ctx.recordings.lock().unwrap().remove(&q.id) {
            Some(path) => path.to_string_lossy().into_owned().into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        },
        _ => StatusCode::BAD_REQUEST.into_response(),
    }
}

// ---------------------------------------------------------------- screen thumbnails

#[derive(Deserialize)]
struct ScreenQ {
    d: String,
}

/// A small, recent picture of the phone screen for the home page.
async fn screen(State(ctx): State<Ctx>, Query(q): Query<ScreenQ>) -> Response {
    let fresh = |ctx: &Ctx| {
        ctx.screens
            .lock()
            .unwrap()
            .get(&q.d)
            .filter(|(t, _)| t.elapsed() < std::time::Duration::from_secs(6))
            .map(|(_, b)| b.clone())
    };
    let jpeg = |b: Vec<u8>| {
        (
            [
                (header::CONTENT_TYPE, "image/jpeg"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            b,
        )
            .into_response()
    };
    if let Some(b) = fresh(&ctx) {
        return jpeg(b);
    }
    if ctx.app.devices.caps(&q.d).await.is_err() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let _permit = ctx.screen_slots.acquire().await;
    if let Some(b) = fresh(&ctx) {
        return jpeg(b);
    }
    let Ok(png) = crate::adb::exec(&q.d, "screencap -p").await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let made = tokio::task::spawn_blocking(move || {
        let img = image::load_from_memory(&png).ok()?;
        let small = img.thumbnail(420, 900).to_rgb8();
        let mut out = std::io::Cursor::new(Vec::new());
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 80)
            .encode_image(&small)
            .ok()?;
        Some(out.into_inner())
    })
    .await
    .ok()
    .flatten();
    match made {
        Some(b) => {
            ctx.screens
                .lock()
                .unwrap()
                .insert(q.d.clone(), (std::time::Instant::now(), b.clone()));
            jpeg(b)
        }
        None => StatusCode::BAD_GATEWAY.into_response(),
    }
}

/// Saves a photo taken from the phone camera view (PNG body).
async fn snap(State(ctx): State<Ctx>, body: Body) -> Response {
    let Ok(bytes) = axum::body::to_bytes(body, 64 << 20).await else {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    };
    if !bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let dir = ctx.app.pictures_dir();
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response();
    }
    let path = crate::files::free_local(&dir, &format!("Köprü kamera {}.png", crate::stamp()));
    match std::fs::write(&path, &bytes) {
        Ok(()) => path.to_string_lossy().into_owned().into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

#[derive(Deserialize)]
struct ReceivedQ {
    p: String,
}

/// A file a phone sent over Wi-Fi sharing (only inside the save folder).
async fn received(State(ctx): State<Ctx>, Query(q): Query<ReceivedQ>, req: Request) -> Response {
    let root = ctx.app.save_dir();
    let (Ok(root), Ok(path)) = (root.canonicalize(), PathBuf::from(&q.p).canonicalize()) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !path.starts_with(&root) || !path.is_file() {
        return StatusCode::FORBIDDEN.into_response();
    }
    match tower::ServiceExt::oneshot(ServeFile::new(path), req).await {
        Ok(r) => r.map(Body::new),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
