//! Screen mirroring and control through scrcpy-server (protocol of scrcpy
//! 5.0.1, see doc/develop.md in the scrcpy sources).
//!
//! The server is pushed to the phone and started with `tunnel_forward=true`, so
//! it listens on a local socket on the phone; Köprü connects to it through the
//! adb server (`localabstract:` service) without any port forwarding. Video and
//! audio packets go to the UI over the loopback bridge (see `bridge.rs`), where
//! WebCodecs decodes them; control messages come back the same way.

use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, Mutex};
use tokio_util::sync::CancellationToken;

use crate::adb::{self, sync::SyncConn};
use crate::clipboard::ClipboardSync;
use crate::device::Caps;
use crate::tools::{Tools, SCRCPY_VERSION};

const CODEC_H264: u32 = 0x6832_3634;
const CODEC_OPUS: u32 = 0x6f70_7573;
const CODEC_RAW: u32 = 0x0072_6177;

const FLAG_SESSION: u8 = 0x80;
const PTS_CONFIG: u64 = 1 << 62;
const PTS_KEY: u64 = 1 << 61;
const PTS_MASK: u64 = PTS_KEY - 1;

/// Bridge message kinds (first byte of each binary WebSocket message).
pub const MSG_VIDEO_SESSION: u8 = 1;
pub const MSG_VIDEO: u8 = 2;
pub const MSG_AUDIO: u8 = 3;

/// Control message types the UI may send (see scrcpy app/src/control_msg.h).
/// UHID messages are not used by Köprü.
const ALLOWED_CONTROL: [u8; 18] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 22];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorOptions {
    /// false = control-only session (clipboard sync, typing) with no picture.
    #[serde(default = "yes")]
    pub video: bool,
    /// Longest side in pixels; 0 = the phone's own resolution.
    pub max_size: u32,
    pub bit_rate: u32,
    pub max_fps: u32,
    pub audio: bool,
    /// "opus" or "raw"
    pub audio_codec: String,
    pub stay_awake: bool,
    /// Show a camera instead of the screen: "back" or "front" (Android 12+).
    #[serde(default)]
    pub camera: Option<String>,
}

fn yes() -> bool {
    true
}

impl MirrorOptions {
    pub fn control_only() -> Self {
        Self {
            video: false,
            max_size: 0,
            bit_rate: 0,
            max_fps: 0,
            audio: false,
            audio_codec: String::new(),
            stay_awake: false,
            camera: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorInfo {
    pub id: String,
    pub device_name: String,
    /// "opus" | "raw" | null when the phone cannot share its sound.
    pub audio: Option<String>,
}

pub enum Out {
    Bin(Vec<u8>),
    Text(String),
}

pub struct Session {
    pub id: String,
    pub serial: String,
    pub ctrl: mpsc::Sender<Vec<u8>>,
    pub out_rx: Mutex<Option<mpsc::Receiver<Out>>>,
    pub cancel: CancellationToken,
    /// Background control-only session that carries clipboard sync.
    pub clip: bool,
}

impl Session {
    pub fn valid_control(msg: &[u8]) -> bool {
        !msg.is_empty() && msg.len() <= 1 << 18 && ALLOWED_CONTROL.contains(&msg[0])
    }
}

#[derive(Default)]
pub struct Mirrors {
    pub sessions: StdMutex<HashMap<String, Arc<Session>>>,
}

impl Mirrors {
    pub fn get(&self, id: &str) -> Option<Arc<Session>> {
        self.sessions.lock().unwrap().get(id).cloned()
    }

    pub fn all(&self) -> Vec<Arc<Session>> {
        self.sessions.lock().unwrap().values().cloned().collect()
    }

    pub fn stop(&self, id: &str) {
        if let Some(s) = self.get(id) {
            s.cancel.cancel();
        }
    }

    pub fn clip_session(&self, serial: &str) -> Option<Arc<Session>> {
        self.sessions
            .lock()
            .unwrap()
            .values()
            .find(|s| s.clip && s.serial == serial && !s.cancel.is_cancelled())
            .cloned()
    }

    pub fn stop_all(&self) {
        for s in self.all() {
            s.cancel.cancel();
        }
    }
}

/// SET_CLIPBOARD control message.
pub fn set_clipboard_msg(text: &str, paste: bool, sequence: u64) -> Vec<u8> {
    let bytes = utf8_prefix(text, (1 << 18) - 14);
    let mut m = Vec::with_capacity(14 + bytes.len());
    m.push(9);
    m.extend_from_slice(&sequence.to_be_bytes());
    m.push(paste as u8);
    m.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    m.extend_from_slice(bytes);
    m
}

fn utf8_prefix(s: &str, max: usize) -> &[u8] {
    if s.len() <= max {
        return s.as_bytes();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s.as_bytes()[..end]
}

fn random_scid() -> u32 {
    rand::random::<u32>() & 0x7fff_ffff
}

async fn read_exact_or_cancel<R: AsyncRead + Unpin>(
    r: &mut R,
    buf: &mut [u8],
    cancel: &CancellationToken,
) -> Result<(), String> {
    tokio::select! {
        _ = cancel.cancelled() => Err("stopped".into()),
        res = r.read_exact(buf) => res.map(|_| ()).map_err(|e| e.to_string()),
    }
}

/// Each server run gets its own copy: scrcpy deletes its file when it exits,
/// which must not pull the rug from under another session.
pub(crate) async fn push_server(
    tools: &Tools,
    serial: &str,
    caps: Caps,
    path: &str,
) -> Result<(), String> {
    let bytes = tokio::fs::read(&tools.scrcpy_server)
        .await
        .map_err(|e| format!("scrcpy-server: {e}"))?;
    let mut s = SyncConn::open(serial, caps.sync_v2)
        .await
        .map_err(|e| e.to_string())?;
    let mut r = &bytes[..];
    s.send(path, 0o644, 0, &mut r, |_| {}, &CancellationToken::new())
        .await
        .map_err(|e| e.to_string())?;
    s.quit().await;
    Ok(())
}

/// Opens the next server socket. The first one carries a dummy byte that
/// proves the server is really listening (adb accepts the connection even when
/// nothing listens yet).
async fn connect_socket(serial: &str, scid: &str, first: bool) -> Option<TcpStream> {
    let service = format!("localabstract:scrcpy_{scid}");
    let mut s = adb::open(serial, &service).await.ok()?;
    if first {
        let mut b = [0u8; 1];
        match tokio::time::timeout(Duration::from_secs(2), s.read_exact(&mut b)).await {
            Ok(Ok(_)) => {}
            _ => return None,
        }
    }
    let _ = s.set_nodelay(true);
    Some(s)
}

pub async fn start(
    on_end: impl Fn(serde_json::Value) + Send + 'static,
    tools: &Tools,
    mirrors: Arc<Mirrors>,
    clipboard: Arc<ClipboardSync>,
    serial: &str,
    caps: Caps,
    opts: MirrorOptions,
) -> Result<MirrorInfo, String> {
    let scid = format!("{:08x}", random_scid());
    let server_path = format!("/data/local/tmp/kopru-{scid}.jar");
    push_server(tools, serial, caps, &server_path).await?;

    let video_on = opts.video;
    let camera = opts.camera.as_deref().filter(|_| video_on);
    if camera.is_some() && caps.sdk < 31 {
        return Err("CAMERA_UNSUPPORTED".into());
    }
    let audio = video_on && camera.is_none() && opts.audio && caps.sdk >= 30;
    let audio_codec = if opts.audio_codec == "raw" {
        "raw"
    } else {
        "opus"
    };
    let mut cmd = format!(
        "CLASSPATH={server_path} app_process / com.genymobile.scrcpy.Server {SCRCPY_VERSION} \
         scid={scid} log_level=info tunnel_forward=true control=true power_off_on_close=false"
    );
    if video_on {
        // The picture session leaves clipboard sync to the control-only one.
        cmd.push_str(&format!(
            " video_codec=h264 video_bit_rate={} max_fps={} audio={audio} \
             audio_codec={audio_codec} clipboard_autosync=false",
            opts.bit_rate.clamp(500_000, 40_000_000),
            opts.max_fps.clamp(10, 120),
        ));
    } else {
        cmd.push_str(" video=false audio=false clipboard_autosync=true");
    }
    if let Some(facing) = camera {
        let facing = if facing == "front" { "front" } else { "back" };
        cmd.push_str(&format!(" video_source=camera camera_facing={facing}"));
    }
    if video_on && opts.max_size > 0 {
        cmd.push_str(&format!(" max_size={}", opts.max_size.clamp(480, 4096)));
    }
    if video_on && camera.is_none() && opts.stay_awake {
        cmd.push_str(" stay_awake=true");
    }

    // The server's own output: kept for error messages.
    let log = Arc::new(StdMutex::new(String::new()));
    let mut shell = adb::open(serial, &format!("shell:{cmd}"))
        .await
        .map_err(|e| e.to_string())?;
    let server_done = CancellationToken::new();
    let (out_tx, out_rx) = mpsc::channel::<Out>(256);
    {
        let (log, done, tx) = (log.clone(), server_done.clone(), out_tx.clone());
        tauri::async_runtime::spawn(async move {
            let mut buf = [0u8; 4096];
            let mut warned = false;
            while let Ok(n) = shell.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                // Some phones (Xiaomi) refuse injected touches until a
                // developer option is turned on; tell the user once.
                if !warned && chunk.contains("INJECT_EVENTS") {
                    warned = true;
                    let msg = serde_json::json!({ "t": "warn", "code": "INJECT_EVENTS" });
                    let _ = tx.try_send(Out::Text(msg.to_string()));
                }
                let mut l = log.lock().unwrap();
                l.push_str(&chunk);
                if l.len() > 16_000 {
                    let cut = l.len() - 8_000;
                    let cut = (cut..l.len()).find(|&i| l.is_char_boundary(i)).unwrap_or(0);
                    l.drain(..cut);
                }
            }
            done.cancel();
        });
    }
    let server_error = |log: &StdMutex<String>| -> String {
        let text = log.lock().unwrap().clone();
        let lines: Vec<&str> = text
            .lines()
            .filter(|l| l.contains("ERROR") || l.contains("Exception") || l.contains("WARN"))
            .collect();
        if lines.is_empty() {
            format!("SERVER_FAILED: {}", text.trim())
        } else {
            format!("SERVER_FAILED: {}", lines.join("\n"))
        }
    };

    // Sockets open in this order: video, audio, control. The first one carries
    // a dummy byte and the device name.
    let mut first = None;
    for _ in 0..80 {
        if server_done.is_cancelled() {
            return Err(server_error(&log));
        }
        if let Some(s) = connect_socket(serial, &scid, true).await {
            first = Some(s);
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let mut first = first.ok_or_else(|| server_error(&log))?;

    let mut audio_sock = None;
    if audio {
        audio_sock = Some(
            connect_socket(serial, &scid, false)
                .await
                .ok_or_else(|| server_error(&log))?,
        );
    }
    let second_control = if video_on {
        Some(
            connect_socket(serial, &scid, false)
                .await
                .ok_or_else(|| server_error(&log))?,
        )
    } else {
        None
    };

    // The device name comes only after the server accepted every socket.
    let mut meta = [0u8; 64];
    tokio::time::timeout(Duration::from_secs(10), first.read_exact(&mut meta))
        .await
        .map_err(|_| server_error(&log))?
        .map_err(|e| e.to_string())?;
    let end = meta.iter().position(|&b| b == 0).unwrap_or(meta.len());
    let device_name = String::from_utf8_lossy(&meta[..end]).into_owned();

    let (mut video, control) = match second_control {
        Some(c) => (Some(first), c),
        None => (None, first),
    };

    let mut codec = [0u8; 4];
    if let Some(v) = video.as_mut() {
        v.read_exact(&mut codec).await.map_err(|e| e.to_string())?;
        if u32::from_be_bytes(codec) != CODEC_H264 {
            return Err(server_error(&log));
        }
    }
    let mut audio_name = None;
    if let Some(a) = audio_sock.as_mut() {
        a.read_exact(&mut codec).await.map_err(|e| e.to_string())?;
        match u32::from_be_bytes(codec) {
            CODEC_OPUS => audio_name = Some("opus".to_string()),
            CODEC_RAW => audio_name = Some("raw".to_string()),
            // 0: the phone cannot capture audio, 1: config error. Video goes on.
            _ => audio_sock = None,
        }
    }

    let id = format!("m{scid}");
    let cancel = CancellationToken::new();
    let (ctrl_tx, mut ctrl_rx) = mpsc::channel::<Vec<u8>>(256);
    let session = Arc::new(Session {
        id: id.clone(),
        serial: serial.to_string(),
        ctrl: ctrl_tx,
        out_rx: Mutex::new(Some(out_rx)),
        cancel: cancel.clone(),
        clip: !video_on,
    });
    mirrors
        .sessions
        .lock()
        .unwrap()
        .insert(id.clone(), session.clone());

    let reason = Arc::new(StdMutex::new(String::new()));
    let finish = {
        let (cancel, reason) = (cancel.clone(), reason.clone());
        move |why: String| {
            let mut r = reason.lock().unwrap();
            if r.is_empty() {
                *r = why;
            }
            cancel.cancel();
        }
    };

    // Video packets.
    if let Some(mut video) = video {
        let (tx, cancel, finish) = (out_tx.clone(), cancel.clone(), finish.clone());
        tauri::async_runtime::spawn(async move {
            let res = pump_media(&mut video, &tx, &cancel, true).await;
            finish(res.err().unwrap_or_default());
        });
    }
    // Audio packets.
    if let Some(mut a) = audio_sock {
        let (tx, cancel) = (out_tx.clone(), cancel.clone());
        tauri::async_runtime::spawn(async move {
            // Losing audio is not a reason to stop the picture.
            let _ = pump_media(&mut a, &tx, &cancel, false).await;
        });
    }

    let (mut ctrl_r, mut ctrl_w) = control.into_split();
    // UI -> phone.
    {
        let (cancel, finish) = (cancel.clone(), finish.clone());
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    msg = ctrl_rx.recv() => match msg {
                        Some(m) => if ctrl_w.write_all(&m).await.is_err() {
                            finish("control connection lost".into());
                            break;
                        },
                        None => break,
                    }
                }
            }
            let _ = ctrl_w.shutdown().await;
        });
    }
    // Phone -> UI: clipboard changes.
    {
        let (tx, cancel, clipboard) = (out_tx.clone(), cancel.clone(), clipboard.clone());
        tauri::async_runtime::spawn(async move {
            let mut t = [0u8; 1];
            loop {
                if read_exact_or_cancel(&mut ctrl_r, &mut t, &cancel)
                    .await
                    .is_err()
                {
                    break;
                }
                match t[0] {
                    0 => {
                        let mut l = [0u8; 4];
                        if read_exact_or_cancel(&mut ctrl_r, &mut l, &cancel)
                            .await
                            .is_err()
                        {
                            break;
                        }
                        let len = u32::from_be_bytes(l) as usize;
                        if len > 1 << 20 {
                            break;
                        }
                        let mut text = vec![0u8; len];
                        if read_exact_or_cancel(&mut ctrl_r, &mut text, &cancel)
                            .await
                            .is_err()
                        {
                            break;
                        }
                        let text = String::from_utf8_lossy(&text).into_owned();
                        clipboard.phone_copied(&text);
                        let msg = serde_json::json!({ "t": "clipboard", "text": text });
                        // Control-only sessions have no window reading them.
                        let _ = tx.try_send(Out::Text(msg.to_string()));
                    }
                    1 => {
                        let mut seq = [0u8; 8];
                        if read_exact_or_cancel(&mut ctrl_r, &mut seq, &cancel)
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                    2 => {
                        let mut h = [0u8; 4];
                        if read_exact_or_cancel(&mut ctrl_r, &mut h, &cancel)
                            .await
                            .is_err()
                        {
                            break;
                        }
                        let mut d = vec![0u8; u16::from_be_bytes([h[2], h[3]]) as usize];
                        if read_exact_or_cancel(&mut ctrl_r, &mut d, &cancel)
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                    _ => break,
                }
            }
        });
    }
    // The server process exiting ends the session too.
    {
        let (done, finish) = (server_done.clone(), finish.clone());
        let log = log.clone();
        tauri::async_runtime::spawn(async move {
            done.cancelled().await;
            let text = log.lock().unwrap().clone();
            finish(format!("server stopped: {}", text.trim()));
        });
    }
    // The UI must pick the stream up quickly, or nobody is watching.
    if video_on {
        let (session, finish) = (session.clone(), finish.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(15)).await;
            if session.out_rx.lock().await.is_some() {
                finish("nobody connected to the stream".into());
            }
        });
    }
    // Teardown.
    {
        let (mirrors, id2, serial2) = (mirrors.clone(), id.clone(), serial.to_string());
        tauri::async_runtime::spawn(async move {
            cancel.cancelled().await;
            let why = reason.lock().unwrap().clone();
            let msg = serde_json::json!({ "t": "end", "reason": why });
            let _ = out_tx.try_send(Out::Text(msg.to_string()));
            drop(out_tx);
            mirrors.sessions.lock().unwrap().remove(&id2);
            on_end(serde_json::json!({ "id": id2, "serial": serial2, "reason": why }));
        });
    }

    Ok(MirrorInfo {
        id,
        device_name,
        audio: audio_name,
    })
}

/// Reads scrcpy media packets and forwards them to the UI.
async fn pump_media(
    sock: &mut TcpStream,
    tx: &mpsc::Sender<Out>,
    cancel: &CancellationToken,
    video: bool,
) -> Result<(), String> {
    let mut h = [0u8; 12];
    loop {
        read_exact_or_cancel(sock, &mut h, cancel).await?;
        if video && h[0] & FLAG_SESSION != 0 {
            let mut m = Vec::with_capacity(10);
            m.push(MSG_VIDEO_SESSION);
            m.extend_from_slice(&h[4..12]);
            tx.send(Out::Bin(m)).await.map_err(|_| "ui gone")?;
            continue;
        }
        let pts_flags = u64::from_be_bytes(h[0..8].try_into().unwrap());
        let size = u32::from_be_bytes(h[8..12].try_into().unwrap()) as usize;
        if size > 64 << 20 {
            return Err("packet too large".into());
        }
        let mut flags = 0u8;
        if pts_flags & PTS_CONFIG != 0 {
            flags |= 1;
        }
        if pts_flags & PTS_KEY != 0 {
            flags |= 2;
        }
        let pts = if flags & 1 != 0 {
            0
        } else {
            pts_flags & PTS_MASK
        };
        let mut m = vec![0u8; 10 + size];
        m[0] = if video { MSG_VIDEO } else { MSG_AUDIO };
        m[1] = flags;
        m[2..10].copy_from_slice(&pts.to_be_bytes());
        read_exact_or_cancel(sock, &mut m[10..], cancel).await?;
        tx.send(Out::Bin(m)).await.map_err(|_| "ui gone")?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipboard_message_layout() {
        let m = set_clipboard_msg("hé", true, 7);
        assert_eq!(m[0], 9);
        assert_eq!(&m[1..9], &7u64.to_be_bytes());
        assert_eq!(m[9], 1);
        assert_eq!(&m[10..14], &3u32.to_be_bytes());
        assert_eq!(&m[14..], "hé".as_bytes());
    }

    #[test]
    fn utf8_prefix_keeps_whole_chars() {
        assert_eq!(utf8_prefix("aé", 2), b"a");
        assert_eq!(utf8_prefix("aé", 3), "aé".as_bytes());
    }

    #[test]
    fn control_filter() {
        assert!(Session::valid_control(&[2; 32]));
        assert!(!Session::valid_control(&[12, 0, 0]));
        assert!(!Session::valid_control(&[]));
    }
}
