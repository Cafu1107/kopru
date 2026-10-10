//! Phone file operations over adb: browse, pull, push, delete, rename, and
//! the media list behind the gallery.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio_util::sync::CancellationToken;

use crate::adb::sync::{Entry, SyncConn};
use crate::adb::{self, quote, AdbError};
use crate::device::Caps;
use crate::transfer::Progress;

pub fn err(e: AdbError) -> String {
    match e {
        AdbError::Cancelled => "cancelled".into(),
        other => other.to_string(),
    }
}

/// Joins a phone folder and a child name.
pub fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

pub fn base_name(path: &str) -> &str {
    path.trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or(path)
}

fn ext(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

pub fn media_kind(name: &str) -> Option<&'static str> {
    match ext(name).as_str() {
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "heic" | "heif" | "bmp" | "avif" | "dng" => {
            Some("image")
        }
        "mp4" | "mkv" | "webm" | "3gp" | "mov" | "m4v" | "avi" => Some("video"),
        "mp3" | "m4a" | "aac" | "ogg" | "opus" | "wav" | "flac" | "amr" => Some("audio"),
        _ => None,
    }
}

pub fn mime_of(name: &str) -> &'static str {
    match ext(name).as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "heic" | "heif" => "image/heic",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "3gp" => "video/3gpp",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "pdf" => "application/pdf",
        "txt" | "log" | "md" | "csv" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Makes a phone file name safe for Windows.
pub fn windows_name(name: &str) -> String {
    let mut s: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if (c as u32) < 32 => '_',
            c => c,
        })
        .collect();
    while s.ends_with('.') || s.ends_with(' ') {
        s.pop();
    }
    let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.contains(&stem.as_str()) {
        s.insert(0, '_');
    }
    if s.is_empty() {
        s = "_".into();
    }
    s
}

/// Marks a file that came from a phone the way Windows marks a download
/// from the internet ("Mark of the Web"), so SmartScreen, script hosts and
/// Office Protected View treat it with the same care. Skipped silently where
/// the disk cannot hold it (FAT32 or exFAT sticks).
pub fn mark_from_phone(path: &Path) {
    #[cfg(windows)]
    {
        let mut ads = path.as_os_str().to_owned();
        ads.push(":Zone.Identifier");
        let _ = std::fs::write(PathBuf::from(ads), "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
    #[cfg(not(windows))]
    let _ = path;
}

/// File types Windows would run rather than show. Köprü never launches
/// these itself; it shows them in their folder instead.
pub fn runs_code(path: &Path) -> bool {
    const RUNNABLE: [&str; 44] = [
        "exe",
        "com",
        "scr",
        "pif",
        "bat",
        "cmd",
        "ps1",
        "psm1",
        "psd1",
        "vbs",
        "vbe",
        "js",
        "jse",
        "wsf",
        "wsh",
        "hta",
        "msi",
        "msp",
        "mst",
        "msix",
        "msixbundle",
        "appx",
        "appxbundle",
        "appinstaller",
        "application",
        "appref-ms",
        "lnk",
        "url",
        "scf",
        "reg",
        "cpl",
        "msc",
        "inf",
        "jar",
        "gadget",
        "chm",
        "iso",
        "img",
        "vhd",
        "vhdx",
        "diagcab",
        "settingcontent-ms",
        "library-ms",
        "search-ms",
    ];
    path.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|e| RUNNABLE.contains(&e.as_str()))
}

/// "photo.jpg" -> "photo (2).jpg"
pub fn numbered(name: &str, n: u32) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem} ({n}).{ext}"),
        _ => format!("{name} ({n})"),
    }
}

/// First free name in a PC folder.
pub fn free_local(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    (2..10_000)
        .map(|n| dir.join(numbered(name, n)))
        .find(|p| !p.exists())
        .unwrap_or(first)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileItem {
    pub name: String,
    pub path: String,
    pub dir: bool,
    pub link: bool,
    pub size: u64,
    pub mtime: i64,
}

pub async fn list(serial: &str, caps: Caps, path: &str) -> Result<Vec<FileItem>, String> {
    let mut s = SyncConn::open(serial, caps.sync_v2).await.map_err(err)?;
    let entries = s.list(path).await.map_err(err)?;
    let mut items = Vec::with_capacity(entries.len());
    for e in entries {
        let full = join(path, &e.name);
        // Symlinked folders (like /sdcard itself) should open like folders.
        let dir = e.is_dir()
            || (e.is_link() && matches!(s.stat(&full).await, Ok(Some(st)) if st.is_dir()));
        items.push(FileItem {
            dir,
            link: e.is_link(),
            path: full,
            name: e.name,
            size: e.size,
            mtime: e.mtime,
        });
    }
    s.quit().await;
    if items.is_empty() {
        // An unreadable folder lists as empty; say so instead.
        let probe = adb::shell(
            serial,
            &format!("ls {} >/dev/null", quote(path)),
            caps.shell_v2,
        )
        .await
        .map_err(err)?;
        if !probe.ok() {
            return Err(probe.error_text());
        }
    }
    items.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(items)
}

async fn sh(serial: &str, caps: Caps, cmd: &str) -> Result<String, String> {
    let out = adb::shell(serial, cmd, caps.shell_v2).await.map_err(err)?;
    if out.ok() && (caps.shell_v2 || out.stdout.trim().is_empty()) {
        Ok(out.stdout)
    } else {
        Err(out.error_text())
    }
}

pub async fn mkdir(serial: &str, caps: Caps, path: &str) -> Result<(), String> {
    sh(serial, caps, &format!("mkdir -p {}", quote(path)))
        .await
        .map(|_| ())
}

pub async fn delete(serial: &str, caps: Caps, paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    for p in paths {
        if !deletable(p) {
            return Err(format!("refusing to delete {p}"));
        }
    }
    let args: Vec<String> = paths.iter().map(|p| quote(p)).collect();
    sh(serial, caps, &format!("rm -rf {}", args.join(" "))).await?;
    let media: Vec<String> = paths
        .iter()
        .filter(|p| media_kind(p).is_some())
        .cloned()
        .collect();
    scan_media(serial, caps, &media).await;
    Ok(())
}

/// Only things inside user storage, never a storage root itself.
fn deletable(path: &str) -> bool {
    let t = path.trim_end_matches('/');
    if t.split('/').any(|part| part == ".." || part == ".") {
        return false;
    }
    let inside = |prefix: &str| {
        t.strip_prefix(prefix)
            .is_some_and(|rest| !rest.is_empty() && !rest.starts_with('/'))
    };
    if t.starts_with("/storage/emulated/") {
        return inside("/storage/emulated/0/");
    }
    if inside("/sdcard/") {
        return true;
    }
    // SD cards: /storage/XXXX-XXXX/<something>
    t.starts_with("/storage/") && t.matches('/').count() >= 3 && !t.starts_with("/storage/self")
}

pub async fn rename(serial: &str, caps: Caps, from: &str, to: &str) -> Result<(), String> {
    if base_name(to).is_empty() || base_name(to).contains('/') {
        return Err("invalid name".into());
    }
    let cmd = format!(
        "[ -e {to} ] && echo EXISTS || mv {from} {to}",
        from = quote(from),
        to = quote(to)
    );
    let out = sh(serial, caps, &cmd).await?;
    if out.contains("EXISTS") {
        return Err("EXISTS".into());
    }
    scan_media(
        serial,
        caps,
        &[from.to_string(), to.to_string()]
            .into_iter()
            .filter(|p| media_kind(p).is_some())
            .collect::<Vec<_>>(),
    )
    .await;
    Ok(())
}

/// Tells the phone's media library about added/removed files so they show up
/// in (or disappear from) the Gallery app right away.
pub async fn scan_media(serial: &str, caps: Caps, paths: &[String]) {
    if paths.is_empty() {
        return;
    }
    // `cmd activity` talks to the running system; `am` starts a JVM per call.
    let tool = if caps.sdk >= 24 { "cmd activity" } else { "am" };
    let mut script = String::new();
    for p in paths.iter().take(400) {
        let uri = format!("file://{}", encode_path(p));
        script.push_str(&format!(
            "{tool} broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d {} >/dev/null 2>&1; ",
            quote(&uri)
        ));
    }
    let _ = adb::shell(serial, &script, caps.shell_v2).await;
}

fn encode_path(p: &str) -> String {
    use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};
    const SET: &AsciiSet = &CONTROLS
        .add(b' ')
        .add(b'"')
        .add(b'#')
        .add(b'%')
        .add(b'<')
        .add(b'>')
        .add(b'?')
        .add(b'`')
        .add(b'{')
        .add(b'}')
        .add(b'\'');
    utf8_percent_encode(p, SET).to_string()
}

// ---------------------------------------------------------------- pull

struct RemoteFile {
    remote: String,
    /// Path relative to the destination folder.
    rel: PathBuf,
    size: u64,
    mtime: i64,
}

async fn walk_remote(
    s: &mut SyncConn,
    remote: &str,
    rel: PathBuf,
    out: &mut Vec<RemoteFile>,
    dirs: &mut Vec<PathBuf>,
    cancel: &CancellationToken,
) -> Result<(), AdbError> {
    let mut stack = vec![(remote.to_string(), rel)];
    while let Some((dir, rel)) = stack.pop() {
        if cancel.is_cancelled() {
            return Err(AdbError::Cancelled);
        }
        dirs.push(rel.clone());
        let entries: Vec<Entry> = s.list(&dir).await?;
        for e in entries {
            let child_rel = rel.join(windows_name(&e.name));
            let child = join(&dir, &e.name);
            if e.is_dir() {
                stack.push((child, child_rel));
            } else if e.is_file() {
                out.push(RemoteFile {
                    remote: child,
                    rel: child_rel,
                    size: e.size,
                    mtime: e.mtime,
                });
            }
        }
    }
    Ok(())
}

/// Copies phone files/folders into `dest`. Returns the top-level PC paths.
pub async fn pull(
    serial: &str,
    caps: Caps,
    remotes: &[String],
    dest: &Path,
    p: &mut Progress,
) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let cancel = p.cancel.clone();
    let mut s = SyncConn::open(serial, caps.sync_v2).await.map_err(err)?;

    let mut files = Vec::new();
    let mut dirs = Vec::new();
    let mut tops = Vec::new();
    for remote in remotes {
        let st = s
            .stat(remote)
            .await
            .map_err(err)?
            .ok_or_else(|| format!("NOT_FOUND: {remote}"))?;
        let top = free_local(dest, &windows_name(base_name(remote)));
        let top_rel = PathBuf::from(top.file_name().unwrap_or_default());
        tops.push(top.to_string_lossy().into_owned());
        if st.is_dir() {
            walk_remote(&mut s, remote, top_rel, &mut files, &mut dirs, &cancel)
                .await
                .map_err(err)?;
        } else {
            files.push(RemoteFile {
                remote: remote.clone(),
                rel: top_rel,
                size: st.size,
                mtime: st.mtime,
            });
        }
    }
    p.plan(files.len() as u32, files.iter().map(|f| f.size).sum());

    for d in &dirs {
        std::fs::create_dir_all(dest.join(d)).map_err(|e| e.to_string())?;
    }
    for f in &files {
        let local = dest.join(&f.rel);
        if let Some(parent) = local.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        p.file(base_name(&f.remote));
        let part = local.with_file_name(format!(
            "{}.kopru-part",
            local.file_name().unwrap_or_default().to_string_lossy()
        ));
        let file = tokio::fs::File::create(&part)
            .await
            .map_err(|e| e.to_string())?;
        let mut w = BufWriter::with_capacity(256 * 1024, file);
        let mut last = 0u64;
        let res = s
            .recv(
                &f.remote,
                &mut w,
                |n| {
                    p.add(n - last);
                    last = n;
                },
                &cancel,
            )
            .await;
        drop(w);
        if let Err(e) = res {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(err(e));
        }
        tokio::fs::rename(&part, &local)
            .await
            .map_err(|e| e.to_string())?;
        mark_from_phone(&local);
        if f.mtime > 0 {
            let t = std::time::UNIX_EPOCH + std::time::Duration::from_secs(f.mtime as u64);
            if let Ok(file) = std::fs::File::options().write(true).open(&local) {
                let _ = file.set_modified(t);
            }
        }
        p.file_done();
    }
    s.quit().await;
    Ok(tops)
}

// ---------------------------------------------------------------- push

struct LocalFile {
    local: PathBuf,
    remote: String,
    size: u64,
    mtime: u32,
}

fn walk_local(
    path: &Path,
    remote: String,
    out: &mut Vec<LocalFile>,
    dirs: &mut Vec<String>,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(path)?;
    if meta.is_dir() {
        dirs.push(remote.clone());
        for entry in std::fs::read_dir(path)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            walk_local(&entry.path(), join(&remote, &name), out, dirs)?;
        }
    } else if meta.is_file() {
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as u32)
            .unwrap_or(0);
        out.push(LocalFile {
            local: path.to_path_buf(),
            remote,
            size: meta.len(),
            mtime,
        });
    }
    Ok(())
}

/// Copies PC files/folders into a phone folder. Returns the phone paths of the
/// copied files (for the media scan).
pub async fn push(
    serial: &str,
    caps: Caps,
    locals: &[PathBuf],
    remote_dir: &str,
    p: &mut Progress,
) -> Result<Vec<String>, String> {
    let cancel = p.cancel.clone();
    let mut s = SyncConn::open(serial, caps.sync_v2).await.map_err(err)?;
    let mut files = Vec::new();
    let mut dirs = Vec::new();
    for local in locals {
        let name = local
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .ok_or("invalid path")?;
        // Do not overwrite something already on the phone.
        let mut target = join(remote_dir, &name);
        let mut n = 2;
        while s.stat(&target).await.map_err(err)?.is_some() && n < 1000 {
            target = join(remote_dir, &numbered(&name, n));
            n += 1;
        }
        walk_local(local, target, &mut files, &mut dirs).map_err(|e| e.to_string())?;
    }
    p.plan(files.len() as u32, files.iter().map(|f| f.size).sum());

    let mut written = Vec::new();
    for f in &files {
        p.file(base_name(&f.remote));
        let file = tokio::fs::File::open(&f.local)
            .await
            .map_err(|e| e.to_string())?;
        let mut r = tokio::io::BufReader::with_capacity(256 * 1024, file);
        let mut last = 0u64;
        s.send(
            &f.remote,
            0o660,
            f.mtime,
            &mut r,
            |n| {
                p.add(n - last);
                last = n;
            },
            &cancel,
        )
        .await
        .map_err(err)?;
        written.push(f.remote.clone());
        p.file_done();
    }
    s.quit().await;

    // Folders with no files inside still need to exist.
    if !dirs.is_empty() {
        let args: Vec<String> = dirs.iter().map(|d| quote(d)).collect();
        let _ = adb::shell(
            serial,
            &format!("mkdir -p {}", args.join(" ")),
            caps.shell_v2,
        )
        .await;
    }
    Ok(written)
}

/// Pulls one file into a PC folder under its own name (overwrites).
pub async fn pull_one_to(
    serial: &str,
    caps: Caps,
    remote: &str,
    local: &Path,
    p: &mut Progress,
) -> Result<(), String> {
    let cancel = p.cancel.clone();
    let mut s = SyncConn::open(serial, caps.sync_v2).await.map_err(err)?;
    let st = s
        .stat(remote)
        .await
        .map_err(err)?
        .ok_or_else(|| format!("NOT_FOUND: {remote}"))?;
    p.plan(1, st.size);
    p.file(base_name(remote));
    if let Some(parent) = local.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = local.with_extension("kopru-part");
    let file = tokio::fs::File::create(&part)
        .await
        .map_err(|e| e.to_string())?;
    let mut w = BufWriter::new(file);
    let mut last = 0;
    let res = s
        .recv(
            remote,
            &mut w,
            |n| {
                p.add(n - last);
                last = n;
            },
            &cancel,
        )
        .await;
    w.flush().await.map_err(|e| e.to_string())?;
    drop(w);
    if let Err(e) = res {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(err(e));
    }
    tokio::fs::rename(&part, local)
        .await
        .map_err(|e| e.to_string())?;
    mark_from_phone(local);
    p.file_done();
    s.quit().await;
    Ok(())
}

// ---------------------------------------------------------------- gallery

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub mtime: i64,
    pub kind: &'static str,
    pub album: String,
}

const GALLERY_ROOTS: [&str; 7] = [
    "/sdcard/DCIM",
    "/sdcard/Pictures",
    "/sdcard/Movies",
    "/sdcard/Download",
    "/sdcard/Documents",
    "/sdcard/Android/media/com.whatsapp/WhatsApp/Media",
    "/sdcard/Android/media/org.telegram.messenger/Telegram",
];
const GALLERY_MAX: usize = 30_000;

/// Every photo and video in the usual folders, newest first.
pub async fn gallery(serial: &str, caps: Caps) -> Result<Vec<MediaItem>, String> {
    let mut s = SyncConn::open(serial, caps.sync_v2).await.map_err(err)?;
    let mut out = Vec::new();
    for root in GALLERY_ROOTS {
        let mut stack = vec![(root.to_string(), 0u8)];
        while let Some((dir, depth)) = stack.pop() {
            // Missing or private folders just list empty or fail; skip them.
            let Ok(entries) = s.list(&dir).await else {
                s = SyncConn::open(serial, caps.sync_v2).await.map_err(err)?;
                continue;
            };
            for e in entries {
                if e.name.starts_with('.') {
                    continue;
                }
                let path = join(&dir, &e.name);
                if e.is_dir() {
                    if depth < 5 {
                        stack.push((path, depth + 1));
                    }
                } else if e.is_file() && e.size > 0 {
                    if let Some(kind @ ("image" | "video")) = media_kind(&e.name) {
                        out.push(MediaItem {
                            album: base_name(&dir).to_string(),
                            name: e.name,
                            path,
                            size: e.size,
                            mtime: e.mtime,
                            kind,
                        });
                        if out.len() >= GALLERY_MAX {
                            break;
                        }
                    }
                }
            }
        }
    }
    s.quit().await;
    out.sort_by_key(|m| std::cmp::Reverse(m.mtime));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_windows_safe() {
        assert_eq!(windows_name("a:b?.jpg"), "a_b_.jpg");
        assert_eq!(windows_name("con.txt"), "_con.txt");
        assert_eq!(windows_name("trail. "), "trail");
        assert_eq!(windows_name("ödev şablonu.pdf"), "ödev şablonu.pdf");
    }

    #[test]
    fn knows_files_that_run_code() {
        assert!(runs_code(Path::new(r"C:\x\setup.EXE")));
        assert!(runs_code(Path::new("kısayol.lnk")));
        assert!(runs_code(Path::new("a.tar.ps1")));
        assert!(!runs_code(Path::new("foto.jpg")));
        assert!(!runs_code(Path::new("rapor.pdf")));
        assert!(!runs_code(Path::new("klasör")));
    }

    #[cfg(windows)]
    #[test]
    fn marks_files_from_phones_like_downloads() {
        let dir = std::env::temp_dir().join(format!("kopru-motw-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("telefondan.txt");
        std::fs::write(&f, "merhaba").unwrap();
        mark_from_phone(&f);
        let mut ads = f.as_os_str().to_owned();
        ads.push(":Zone.Identifier");
        let zone = std::fs::read_to_string(PathBuf::from(ads)).unwrap();
        assert!(zone.contains("ZoneId=3"));
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "merhaba");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn numbering() {
        assert_eq!(numbered("photo.jpg", 2), "photo (2).jpg");
        assert_eq!(numbered("Folder", 3), "Folder (3)");
        assert_eq!(numbered(".hidden", 2), ".hidden (2)");
    }

    #[test]
    fn delete_guard() {
        assert!(deletable("/sdcard/DCIM/a.jpg"));
        assert!(deletable("/sdcard/Download/"));
        assert!(deletable("/storage/emulated/0/Music"));
        assert!(deletable("/storage/1A2B-3C4D/DCIM"));
        assert!(!deletable("/sdcard"));
        assert!(!deletable("/sdcard/"));
        assert!(!deletable("/storage/emulated/0"));
        assert!(!deletable("/storage/emulated/0/"));
        assert!(!deletable("/storage/emulated"));
        assert!(!deletable("/storage/1A2B-3C4D"));
        assert!(!deletable("/sdcard/../system"));
        assert!(!deletable("/data/local/tmp/x"));
        assert!(!deletable("/system/app"));
    }

    #[test]
    fn paths() {
        assert_eq!(join("/sdcard", "DCIM"), "/sdcard/DCIM");
        assert_eq!(join("/", "sdcard"), "/sdcard");
        assert_eq!(base_name("/sdcard/DCIM/"), "DCIM");
        assert_eq!(encode_path("/sdcard/a b#1.jpg"), "/sdcard/a%20b%231.jpg");
        assert_eq!(media_kind("IMG.JPG"), Some("image"));
        assert_eq!(media_kind("clip.mp4"), Some("video"));
        assert_eq!(media_kind("doc.pdf"), None);
    }
}
