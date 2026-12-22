mod adb;
mod apps;
mod bridge;
mod clipboard;
mod device;
#[cfg(test)]
mod device_tests;
mod files;
mod mirror;
mod notify;
mod pairing;
mod settings;
mod share;
mod thumbs;
mod tools;
mod transfer;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use rand::RngExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio_util::sync::CancellationToken;

use bridge::BridgeInfo;
use clipboard::ClipboardSync;
use device::{Device, Devices};
use mirror::{MirrorInfo, MirrorOptions, Mirrors};
use notify::Notifications;
use settings::Settings;
use share::Share;
use tools::Tools;
use transfer::Transfers;

pub struct AppState {
    pub app: AppHandle,
    pub tools: Tools,
    pub devices: Arc<Devices>,
    pub transfers: Arc<Transfers>,
    pub mirrors: Arc<Mirrors>,
    pub clipboard: Arc<ClipboardSync>,
    pub share: Arc<Share>,
    pub settings: Mutex<Settings>,
    pub cache_dir: PathBuf,
    pub thumb_slots: tokio::sync::Semaphore,
    pub bridge: OnceLock<BridgeInfo>,
    pub owns_adb: AtomicBool,
    pub adb_error: Mutex<Option<String>>,
    pub notifications: Arc<Notifications>,
    pair_cancel: Mutex<Option<CancellationToken>>,
}

impl AppState {
    pub fn save_dir(&self) -> PathBuf {
        self.settings.lock().unwrap().save_dir(&self.app)
    }

    pub fn videos_dir(&self) -> PathBuf {
        self.app
            .path()
            .video_dir()
            .unwrap_or_else(|_| self.save_dir())
            .join("Köprü")
    }

    pub fn pictures_dir(&self) -> PathBuf {
        self.app
            .path()
            .picture_dir()
            .unwrap_or_else(|_| self.save_dir())
            .join("Köprü")
    }
}

type St<'a> = State<'a, Arc<AppState>>;

pub fn random_token(bytes: usize) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::rng();
    // ~5.95 bits per char; `bytes` sets the strength in bytes of entropy.
    let n = (bytes * 8).div_ceil(5);
    (0..n)
        .map(|_| CHARS[rng.random_range(0..CHARS.len())] as char)
        .collect()
}

/// Local time for file names, e.g. "2026-10-09 21.04.33".
pub fn stamp() -> String {
    // On Windows the local offset is always known; UTC is only a fallback.
    let now = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    stamp_of(now)
}

fn stamp_of(t: time::OffsetDateTime) -> String {
    format!(
        "{:04}-{:02}-{:02} {:02}.{:02}.{:02}",
        t.year(),
        u8::from(t.month()),
        t.day(),
        t.hour(),
        t.minute(),
        t.second()
    )
}

// ---------------------------------------------------------------- app

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    bridge_port: u16,
    bridge_token: String,
    pc_name: String,
    adb_error: Option<String>,
    save_dir: String,
}

#[tauri::command]
fn app_info(state: St<'_>) -> AppInfo {
    let bridge = state.bridge.get().cloned();
    AppInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        bridge_port: bridge.as_ref().map(|b| b.port).unwrap_or(0),
        bridge_token: bridge.map(|b| b.token).unwrap_or_default(),
        pc_name: share::pc_name(),
        adb_error: state.adb_error.lock().unwrap().clone(),
        save_dir: state.save_dir().to_string_lossy().into_owned(),
    }
}

#[tauri::command]
fn settings_get(state: St<'_>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
async fn settings_set(state: St<'_>, settings: Settings) -> Result<Settings, String> {
    let (clip_on, port_changed) = {
        let mut s = state.settings.lock().unwrap();
        let port_changed = s.share_port != settings.share_port;
        // Approved phones are managed by the share commands only, the file
        // version by settings.rs.
        let phones = std::mem::take(&mut s.phones);
        let version = s.version;
        *s = settings;
        s.phones = phones;
        s.version = version;
        s.save(&state.app)?;
        (s.clipboard_sync, port_changed)
    };
    state.clipboard.enabled.store(clip_on, Ordering::Relaxed);
    if !clip_on {
        for s in state.mirrors.all() {
            if s.clip {
                s.cancel.cancel();
            }
        }
    }
    if port_changed {
        share::start(state.inner().clone()).await;
    }
    Ok(state.settings.lock().unwrap().clone())
}

#[tauri::command]
fn reveal(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    open_or_reveal(&app, &path)
}

/// Opens a file with its app, except files that would run code: those are
/// shown in their folder, so one click on something a phone sent never
/// starts a program.
fn open_or_reveal(app: &AppHandle, path: &str) -> Result<(), String> {
    let p = std::path::Path::new(path);
    if p.is_file() && files::runs_code(p) {
        let name = p
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let _ = app.emit("open-guarded", name);
        return app
            .opener()
            .reveal_item_in_dir(path)
            .map_err(|e| e.to_string());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- devices

#[tauri::command]
async fn devices(state: St<'_>) -> Result<Vec<Device>, String> {
    Ok(state.devices.list().await)
}

#[tauri::command]
async fn device_refresh(state: St<'_>, serial: String) -> Result<Option<Device>, String> {
    device::refresh_status(&state.devices, &serial).await;
    Ok(state.devices.get(&serial).await)
}

#[tauri::command]
async fn adb_restart(state: St<'_>) -> Result<(), String> {
    let _ = adb::request("host:kill").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let owns = state.tools.ensure_server().await?;
    state.owns_adb.store(owns, Ordering::Relaxed);
    *state.adb_error.lock().unwrap() = None;
    Ok(())
}

// ---------------------------------------------------------------- files

#[tauri::command]
async fn fs_list(
    state: St<'_>,
    serial: String,
    path: String,
) -> Result<Vec<files::FileItem>, String> {
    let caps = state.devices.caps(&serial).await?;
    files::list(&serial, caps, &path).await
}

#[tauri::command]
async fn fs_mkdir(state: St<'_>, serial: String, path: String) -> Result<(), String> {
    let caps = state.devices.caps(&serial).await?;
    files::mkdir(&serial, caps, &path).await
}

#[tauri::command]
async fn fs_delete(state: St<'_>, serial: String, paths: Vec<String>) -> Result<(), String> {
    let caps = state.devices.caps(&serial).await?;
    files::delete(&serial, caps, &paths).await
}

#[tauri::command]
async fn fs_rename(state: St<'_>, serial: String, from: String, to: String) -> Result<(), String> {
    let caps = state.devices.caps(&serial).await?;
    files::rename(&serial, caps, &from, &to).await
}

#[tauri::command]
async fn gallery(state: St<'_>, serial: String) -> Result<Vec<files::MediaItem>, String> {
    let caps = state.devices.caps(&serial).await?;
    files::gallery(&serial, caps).await
}

fn label_for(paths: &[String]) -> String {
    match paths {
        [one] => files::base_name(one).to_string(),
        many => format!("{} items", many.len()),
    }
}

/// Phone -> PC. Runs in the background; progress arrives as "transfer" events.
#[tauri::command]
async fn pull(
    state: St<'_>,
    serial: String,
    paths: Vec<String>,
    dest: Option<String>,
) -> Result<u64, String> {
    let caps = state.devices.caps(&serial).await?;
    let dest = dest
        .filter(|d| !d.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| state.save_dir());
    let mut p = state.transfers.start(
        &state.app,
        "pull",
        &serial,
        label_for(&paths),
        dest.to_string_lossy().into_owned(),
    );
    let id = p.id();
    tauri::async_runtime::spawn(async move {
        let res = files::pull(&serial, caps, &paths, &dest, &mut p).await;
        let _ = p.finish(res);
    });
    Ok(id)
}

/// PC -> phone.
#[tauri::command]
async fn push(
    state: St<'_>,
    serial: String,
    paths: Vec<String>,
    remote_dir: String,
) -> Result<u64, String> {
    let caps = state.devices.caps(&serial).await?;
    let locals: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let mut p = state.transfers.start(
        &state.app,
        "push",
        &serial,
        label_for(&paths),
        remote_dir.clone(),
    );
    let id = p.id();
    tauri::async_runtime::spawn(async move {
        let res = files::push(&serial, caps, &locals, &remote_dir, &mut p).await;
        if let Ok(written) = &res {
            let media: Vec<String> = written
                .iter()
                .filter(|w| files::media_kind(w).is_some())
                .cloned()
                .collect();
            let serial2 = serial.clone();
            tauri::async_runtime::spawn(async move {
                files::scan_media(&serial2, caps, &media).await;
            });
        }
        let _ = p.finish(res);
    });
    Ok(id)
}

#[tauri::command]
fn transfer_cancel(state: St<'_>, id: u64) {
    state.transfers.cancel(id);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenStarted {
    id: u64,
    /// File name inside the temporary folder (served by the bridge).
    name: String,
    path: String,
}

/// Copies a phone file into a temporary PC folder, then opens it with its
/// Windows app (`launch`) or leaves it for the in-app viewer.
#[tauri::command]
async fn open_remote(
    state: St<'_>,
    serial: String,
    path: String,
    size: u64,
    mtime: i64,
    launch: bool,
) -> Result<OpenStarted, String> {
    let caps = state.devices.caps(&serial).await?;
    let dir = state.cache_dir.join("open");
    let key = thumbs::cache_file(&dir, &serial, &path, size, mtime);
    let stem = key
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let name = format!(
        "{}-{}",
        &stem[..8.min(stem.len())],
        files::windows_name(files::base_name(&path))
    );
    let local = dir.join(&name);
    let mut p = state.transfers.start(
        &state.app,
        "open",
        &serial,
        files::base_name(&path).to_string(),
        dir.to_string_lossy().into_owned(),
    );
    let id = p.id();
    let app = state.app.clone();
    let local2 = local.clone();
    tauri::async_runtime::spawn(async move {
        let res = if local2.is_file() {
            p.plan(1, size);
            Ok(())
        } else {
            files::pull_one_to(&serial, caps, &path, &local2, &mut p).await
        };
        let res = res.map(|_| vec![local2.to_string_lossy().into_owned()]);
        if res.is_ok() && launch {
            let _ = open_or_reveal(&app, &local2.to_string_lossy());
        }
        let _ = p.finish(res);
    });
    Ok(OpenStarted {
        id,
        name,
        path: local.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
async fn install_apk(state: St<'_>, serial: String, path: String) -> Result<u64, String> {
    let caps = state.devices.caps(&serial).await?;
    let local = PathBuf::from(&path);
    let mut p = state.transfers.start(
        &state.app,
        "install",
        &serial,
        files::base_name(&path.replace('\\', "/")).to_string(),
        String::new(),
    );
    let id = p.id();
    tauri::async_runtime::spawn(async move {
        let res = async {
            let tmp = "/data/local/tmp/kopru-install.apk";
            let size = std::fs::metadata(&local).map_err(|e| e.to_string())?.len();
            p.plan(1, size);
            let file = tokio::fs::File::open(&local)
                .await
                .map_err(|e| e.to_string())?;
            let mut r = tokio::io::BufReader::new(file);
            let mut s = adb::sync::SyncConn::open(&serial, caps.sync_v2)
                .await
                .map_err(files::err)?;
            let mut last = 0u64;
            let cancel = p.cancel.clone();
            s.send(
                tmp,
                0o644,
                0,
                &mut r,
                |n| {
                    p.add(n - last);
                    last = n;
                },
                &cancel,
            )
            .await
            .map_err(files::err)?;
            s.quit().await;
            p.file("install");
            let out = adb::shell(
                &serial,
                &format!("pm install -r {tmp}; rm -f {tmp}"),
                caps.shell_v2,
            )
            .await
            .map_err(files::err)?;
            if out.stdout.contains("Success") {
                Ok(vec![])
            } else {
                Err(format!("INSTALL_FAILED: {}", out.error_text()))
            }
        }
        .await;
        let _ = p.finish(res);
    });
    Ok(id)
}

#[tauri::command]
async fn screenshot(state: St<'_>, serial: String) -> Result<String, String> {
    state.devices.caps(&serial).await?;
    let png = adb::exec(&serial, "screencap -p")
        .await
        .map_err(files::err)?;
    if !png.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Err(format!(
            "SCREENSHOT_FAILED: {}",
            String::from_utf8_lossy(&png[..png.len().min(200)])
        ));
    }
    let dir = state.pictures_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = files::free_local(&dir, &format!("Köprü ekran {}.png", stamp()));
    std::fs::write(&path, png).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------- mirror

fn ended_emitter(app: &AppHandle) -> impl Fn(serde_json::Value) + Send + 'static {
    let app = app.clone();
    move |v| {
        let _ = app.emit("mirror-ended", v);
    }
}

#[tauri::command]
async fn mirror_start(
    state: St<'_>,
    serial: String,
    options: MirrorOptions,
) -> Result<MirrorInfo, String> {
    let caps = state.devices.caps(&serial).await?;
    mirror::start(
        ended_emitter(&state.app),
        &state.tools,
        state.mirrors.clone(),
        state.clipboard.clone(),
        &serial,
        caps,
        options,
    )
    .await
}

#[tauri::command]
fn mirror_stop(state: St<'_>, id: String) {
    state.mirrors.stop(&id);
}

/// Ctrl+V on the phone screen: pastes the PC clipboard into the phone.
#[tauri::command]
async fn mirror_paste(state: St<'_>, id: String) -> Result<(), String> {
    let session = state.mirrors.get(&id).ok_or("DEVICE_GONE")?;
    let clipboard = state.clipboard.clone();
    let text = tokio::task::spawn_blocking(move || clipboard.pc_text())
        .await
        .map_err(|e| e.to_string())?
        .ok_or("CLIPBOARD_EMPTY")?;
    session
        .ctrl
        .send(mirror::set_clipboard_msg(&text, true, 0))
        .await
        .map_err(|_| "DEVICE_GONE".to_string())
}

/// A control-only session for clipboard and text (started on demand).
async fn control_session(
    state: &Arc<AppState>,
    serial: &str,
) -> Result<Arc<mirror::Session>, String> {
    if let Some(s) = state.mirrors.clip_session(serial) {
        return Ok(s);
    }
    let caps = state.devices.caps(serial).await?;
    let info = mirror::start(
        ended_emitter(&state.app),
        &state.tools,
        state.mirrors.clone(),
        state.clipboard.clone(),
        serial,
        caps,
        MirrorOptions::control_only(),
    )
    .await?;
    state
        .mirrors
        .get(&info.id)
        .ok_or_else(|| "control session ended".to_string())
}

/// Sends text to the phone. `mode`: "paste" (types into the focused field),
/// "clipboard" (phone clipboard only), "share" (Android share sheet),
/// "open" (opens a link in the phone's browser).
#[tauri::command]
async fn send_text(
    state: St<'_>,
    serial: String,
    text: String,
    mode: String,
) -> Result<(), String> {
    let caps = state.devices.caps(&serial).await?;
    match mode.as_str() {
        "paste" | "clipboard" => {
            let s = control_session(state.inner(), &serial).await?;
            s.ctrl
                .send(mirror::set_clipboard_msg(&text, mode == "paste", 0))
                .await
                .map_err(|_| "control session ended".to_string())
        }
        "open" => {
            let url = text.trim();
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("NOT_A_LINK".into());
            }
            let out = adb::shell(
                &serial,
                &format!(
                    "am start -a android.intent.action.VIEW -d {}",
                    adb::quote(url)
                ),
                caps.shell_v2,
            )
            .await
            .map_err(files::err)?;
            if out.ok() && !out.stdout.contains("Error") {
                Ok(())
            } else {
                Err(out.error_text())
            }
        }
        _ => {
            let out = adb::shell(
                &serial,
                &format!(
                    "am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT {}",
                    adb::quote(&text)
                ),
                caps.shell_v2,
            )
            .await
            .map_err(files::err)?;
            if out.ok() && !out.stdout.contains("Error") {
                Ok(())
            } else {
                Err(out.error_text())
            }
        }
    }
}

/// Phones whose clipboard is synced in the background.
fn spawn_clipboard_keeper(state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        let mut failures: std::collections::HashMap<String, u32> = Default::default();
        loop {
            tokio::time::sleep(Duration::from_secs(3)).await;
            if !state.clipboard.enabled.load(Ordering::Relaxed) {
                continue;
            }
            for d in state.devices.list().await {
                if d.state != "device"
                    || !d.ready
                    || state.mirrors.clip_session(&d.serial).is_some()
                {
                    continue;
                }
                let fails = failures.entry(d.serial.clone()).or_default();
                if *fails >= 3 {
                    continue;
                }
                if control_session(&state, &d.serial).await.is_err() {
                    *fails += 1;
                } else {
                    *fails = 0;
                }
            }
        }
    });
}

// ---------------------------------------------------------------- wireless

#[tauri::command]
fn pair_qr_start(state: St<'_>) -> String {
    let qr = pairing::new_qr();
    let text = qr.text.clone();
    let cancel = CancellationToken::new();
    if let Some(old) = state.pair_cancel.lock().unwrap().replace(cancel.clone()) {
        old.cancel();
    }
    let (app, tools) = (state.app.clone(), state.tools.clone());
    tauri::async_runtime::spawn(pairing::qr_flow(app, tools, qr, cancel));
    text
}

#[tauri::command]
fn pair_cancel(state: St<'_>) {
    if let Some(c) = state.pair_cancel.lock().unwrap().take() {
        c.cancel();
    }
}

#[tauri::command]
async fn pair_code(state: St<'_>, addr: String, code: String) -> Result<Option<String>, String> {
    let res = pairing::code_flow(&state.app, &state.tools, &addr, &code).await;
    if let Ok(Some(a)) = &res {
        remember_wifi(&state, a);
    }
    res
}

fn remember_wifi(state: &AppState, addr: &str) {
    let mut s = state.settings.lock().unwrap();
    s.remember_wifi(addr);
    let _ = s.save(&state.app);
}

#[tauri::command]
async fn wifi_connect(state: St<'_>, addr: String) -> Result<String, String> {
    let addr = addr.trim().to_string();
    let addr = if addr.contains(':') {
        addr
    } else {
        format!("{addr}:5555")
    };
    pairing::connect(&addr).await?;
    remember_wifi(&state, &addr);
    Ok(addr)
}

#[tauri::command]
async fn wifi_disconnect(serial: String) -> Result<(), String> {
    pairing::disconnect(&serial).await
}

#[tauri::command]
async fn usb_to_wifi(state: St<'_>, serial: String) -> Result<String, String> {
    device::refresh_status(&state.devices, &serial).await;
    let ip = state
        .devices
        .get(&serial)
        .await
        .and_then(|d| d.ip)
        .ok_or("NO_WIFI")?;
    let addr = pairing::usb_to_wifi(&serial, &ip).await?;
    remember_wifi(&state, &addr);
    Ok(addr)
}

// ---------------------------------------------------------------- share

#[tauri::command]
fn share_info(state: St<'_>) -> share::ShareInfo {
    state.share.refresh_ips();
    state.share.info()
}

#[tauri::command]
fn share_new_code(state: St<'_>) -> share::ShareInfo {
    state.share.new_pair_code();
    state.share.info()
}

#[tauri::command]
fn share_phones(state: St<'_>) -> Vec<share::Phone> {
    state.share.phones()
}

#[tauri::command]
fn share_decide(state: St<'_>, phone: String, allow: bool) {
    state.share.decide(&state, &phone, allow);
}

#[tauri::command]
fn share_forget(state: St<'_>, phone: String) {
    state.share.forget(&state, &phone);
}

#[tauri::command]
fn share_offer(state: St<'_>, paths: Vec<String>) -> Vec<share::Offer> {
    state
        .share
        .offer(paths.into_iter().map(PathBuf::from).collect())
}

#[tauri::command]
fn share_unoffer(state: St<'_>, id: String) -> Vec<share::Offer> {
    state.share.unoffer(&id)
}

#[tauri::command]
fn share_offers(state: St<'_>) -> Vec<share::Offer> {
    state.share.offers()
}

#[tauri::command]
fn share_texts(state: St<'_>) -> Vec<share::TextItem> {
    state.share.texts()
}

#[tauri::command]
fn share_send_text(state: St<'_>, text: String) -> Result<share::TextItem, String> {
    if text.trim().is_empty() {
        return Err("empty".into());
    }
    Ok(state.share.add_text("pc", &text))
}

#[tauri::command]
fn share_clear_texts(state: St<'_>) {
    state.share.clear_texts();
}

// ---------------------------------------------------------------- apps

#[tauri::command]
async fn apps_list(state: St<'_>, serial: String) -> Result<Vec<apps::AppItem>, String> {
    let caps = state.devices.caps(&serial).await?;
    apps::list(&state.tools, &serial, caps).await
}

#[tauri::command]
async fn app_action(
    state: St<'_>,
    serial: String,
    package: String,
    action: String,
) -> Result<(), String> {
    let caps = state.devices.caps(&serial).await?;
    match action.as_str() {
        "launch" => apps::launch(&serial, caps, &package).await,
        "stop" => apps::stop(&serial, caps, &package).await,
        "uninstall" => apps::uninstall(&serial, caps, &package).await,
        _ => Err("unknown action".into()),
    }
}

/// Saves an app's APK file(s) into the save folder (APK subfolder).
#[tauri::command]
async fn app_backup(
    state: St<'_>,
    serial: String,
    package: String,
    name: String,
) -> Result<u64, String> {
    let caps = state.devices.caps(&serial).await?;
    let paths = apps::apk_paths(&serial, caps, &package).await?;
    let base = files::windows_name(&format!("{name} ({package})"));
    let root = state.save_dir().join("APK");
    let mut p = state.transfers.start(
        &state.app,
        "pull",
        &serial,
        name.clone(),
        root.to_string_lossy().into_owned(),
    );
    let id = p.id();
    tauri::async_runtime::spawn(async move {
        let res = async {
            if let [one] = paths.as_slice() {
                let local = files::free_local(&root, &format!("{base}.apk"));
                files::pull_one_to(&serial, caps, one, &local, &mut p).await?;
                Ok(vec![local.to_string_lossy().into_owned()])
            } else {
                // Split APKs: keep them together in one folder.
                let dir = files::free_local(&root, &base);
                files::pull(&serial, caps, &paths, &dir, &mut p).await?;
                Ok(vec![dir.to_string_lossy().into_owned()])
            }
        }
        .await;
        let _ = p.finish(res);
    });
    Ok(id)
}

// ---------------------------------------------------------------- notifications

#[tauri::command]
fn phone_notifications(state: St<'_>) -> Vec<notify::PhoneNotification> {
    state.notifications.all()
}

// ---------------------------------------------------------------- windows and drag

fn mirror_label(serial: &str) -> String {
    let clean: String = serial
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!("mirror-{clean}")
}

/// Opens (or focuses) a separate window that shows one phone's screen.
/// Async on purpose: building a window inside a sync command deadlocks on
/// Windows.
#[tauri::command]
async fn mirror_window(app: AppHandle, serial: String, title: String) -> Result<(), String> {
    let label = mirror_label(&serial);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    // Same page as the main window; an init script tells it which phone
    // to show.
    let init = format!(
        "window.__KOPRU_POPOUT__ = {};",
        serde_json::to_string(&serial).map_err(|e| e.to_string())?
    );
    let w = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .initialization_script(&init)
        .title(format!("{title} · Köprü"))
        .inner_size(430.0, 880.0)
        .min_inner_size(300.0, 420.0)
        .additional_browser_args(&browser_args())
        .build()
        .map_err(|e| e.to_string())?;
    let _ = app.emit(
        "mirror-window",
        serde_json::json!({ "serial": serial, "open": true }),
    );
    let app2 = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Destroyed = e {
            let _ = app2.emit(
                "mirror-window",
                serde_json::json!({ "serial": serial, "open": false }),
            );
        }
    });
    Ok(())
}

#[tauri::command]
fn mirror_windows(app: AppHandle) -> Vec<String> {
    app.webview_windows()
        .keys()
        .filter(|l| l.starts_with("mirror-"))
        .cloned()
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DragReady {
    files: Vec<String>,
    icon: String,
}

/// Copies phone files to a temporary PC folder so they can be dragged out of
/// Köprü into Explorer or onto the desktop.
#[tauri::command]
async fn drag_prepare(
    state: St<'_>,
    serial: String,
    paths: Vec<String>,
) -> Result<DragReady, String> {
    let caps = state.devices.caps(&serial).await?;
    let dir = state.cache_dir.join("drag").join(random_token(6));
    let mut p = state.transfers.start(
        &state.app,
        "drag",
        &serial,
        label_for(&paths),
        dir.to_string_lossy().into_owned(),
    );
    let res = files::pull(&serial, caps, &paths, &dir, &mut p).await;
    let files = p.finish(res)?;
    let icon = state.cache_dir.join("drag-icon.png");
    if !icon.is_file() {
        let _ = std::fs::create_dir_all(&state.cache_dir);
        std::fs::write(&icon, include_bytes!("../icons/128x128.png")).map_err(|e| e.to_string())?;
    }
    Ok(DragReady {
        files,
        icon: icon.to_string_lossy().into_owned(),
    })
}

// ---------------------------------------------------------------- startup

/// WebView2 flags: Tauri's defaults plus audio without a click (the phone's
/// sound starts with the picture).
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
--autoplay-policy=no-user-gesture-required";

fn browser_args() -> String {
    #[cfg(debug_assertions)]
    if let Ok(extra) = std::env::var("KOPRU_BROWSER_ARGS") {
        return format!("{BROWSER_ARGS} {extra}");
    }
    BROWSER_ARGS.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let tools = Tools::locate(&handle)?;
            let settings = Settings::load(&handle);
            let cache_dir = handle
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("kopru"));
            let clip_on = settings.clipboard_sync;
            let state = Arc::new(AppState {
                app: handle.clone(),
                tools: tools.clone(),
                devices: Arc::new(Devices::default()),
                transfers: Arc::new(Transfers::default()),
                mirrors: Arc::new(Mirrors::default()),
                clipboard: Arc::new(ClipboardSync::new(clip_on)),
                share: Share::new(handle.clone()),
                settings: Mutex::new(settings),
                cache_dir,
                thumb_slots: tokio::sync::Semaphore::new(4),
                bridge: OnceLock::new(),
                owns_adb: AtomicBool::new(false),
                adb_error: Mutex::new(None),
                notifications: Arc::new(Notifications::default()),
                pair_cancel: Mutex::new(None),
            });
            app.manage(state.clone());

            // Old temporary copies from previous runs.
            let _ = std::fs::remove_dir_all(state.cache_dir.join("open"));
            let _ = std::fs::remove_dir_all(state.cache_dir.join("drag"));

            tauri::async_runtime::block_on(async {
                let info = bridge::start(state.clone()).await?;
                let _ = state.bridge.set(info);
                share::start(state.clone()).await;
                Ok::<_, String>(())
            })?;

            {
                let state = state.clone();
                tauri::async_runtime::spawn(async move {
                    match state.tools.ensure_server().await {
                        Ok(owns) => state.owns_adb.store(owns, Ordering::Relaxed),
                        Err(e) => {
                            *state.adb_error.lock().unwrap() = Some(e.clone());
                            let _ = state.app.emit("adb-error", e);
                        }
                    }
                    device::spawn_tracker(
                        state.app.clone(),
                        state.devices.clone(),
                        state.tools.clone(),
                    );
                });
            }
            {
                let app = handle.clone();
                let _ = state
                    .clipboard
                    .on_phone_text
                    .set(Box::new(move |text: &str| {
                        let _ = app.emit("phone-clipboard", text);
                    }));
            }
            state.clipboard.clone().spawn_watcher(state.mirrors.clone());
            spawn_clipboard_keeper(state.clone());
            {
                let (s1, s2) = (state.clone(), state.clone());
                notify::spawn_poller(
                    handle.clone(),
                    state.devices.clone(),
                    state.notifications.clone(),
                    move || s1.settings.lock().unwrap().phone_notifications,
                    move |n| {
                        if !s2.settings.lock().unwrap().notify_windows {
                            return;
                        }
                        let title = if n.title.is_empty() {
                            n.package.clone()
                        } else {
                            n.title.clone()
                        };
                        let _ = s2
                            .app
                            .notification()
                            .builder()
                            .title(title)
                            .body(&n.text)
                            .show();
                    },
                );
            }

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Köprü")
                .inner_size(1280.0, 820.0)
                .min_inner_size(940.0, 620.0)
                .center()
                .visible(true)
                .additional_browser_args(&browser_args())
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            settings_get,
            settings_set,
            reveal,
            open_path,
            devices,
            device_refresh,
            adb_restart,
            fs_list,
            fs_mkdir,
            fs_delete,
            fs_rename,
            gallery,
            pull,
            push,
            transfer_cancel,
            open_remote,
            install_apk,
            screenshot,
            mirror_start,
            mirror_stop,
            mirror_paste,
            mirror_window,
            mirror_windows,
            apps_list,
            app_action,
            app_backup,
            phone_notifications,
            drag_prepare,
            send_text,
            pair_qr_start,
            pair_cancel,
            pair_code,
            wifi_connect,
            wifi_disconnect,
            usb_to_wifi,
            share_info,
            share_new_code,
            share_phones,
            share_decide,
            share_forget,
            share_offer,
            share_unoffer,
            share_offers,
            share_texts,
            share_send_text,
            share_clear_texts,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Köprü")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    state.mirrors.stop_all();
                    state.transfers.cancel_all();
                    // Leave adb running if another program started it.
                    if state.owns_adb.load(Ordering::Relaxed) {
                        let _ = tauri::async_runtime::block_on(async {
                            tokio::time::timeout(Duration::from_secs(2), adb::request("host:kill"))
                                .await
                        });
                    }
                }
            }
        });
}

#[cfg(test)]
mod stamp_tests {
    #[test]
    fn file_name_stamp_is_zero_padded_and_has_no_colons() {
        let t = time::OffsetDateTime::from_unix_timestamp(1_791_579_873).unwrap(); // 2026-10-09 21:04:33 UTC
        assert_eq!(super::stamp_of(t), "2026-10-09 21.04.33");
        let s = super::stamp();
        assert_eq!(s.len(), 19);
        assert!(!s.contains(':'));
    }
}
