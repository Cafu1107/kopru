//! Tests against a real Android device or emulator. Ignored by default:
//! `KOPRU_TEST_SERIAL=emulator-5554 cargo test -- --ignored --test-threads=1`

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tokio_util::sync::CancellationToken;

use crate::adb::{self, sync::SyncConn};
use crate::clipboard::ClipboardSync;
use crate::device::Caps;
use crate::mirror::{self, MirrorOptions, Mirrors, Out};
use crate::tools::Tools;

fn serial() -> String {
    std::env::var("KOPRU_TEST_SERIAL").expect("set KOPRU_TEST_SERIAL")
}

async fn caps(serial: &str) -> Caps {
    let f = adb::features(serial).await.expect("features");
    let has = |x: &str| f.iter().any(|y| y == x);
    let sdk = adb::shell(serial, "getprop ro.build.version.sdk", has("shell_v2"))
        .await
        .unwrap()
        .stdout
        .trim()
        .parse()
        .unwrap_or(0);
    Caps {
        shell_v2: has("shell_v2"),
        sync_v2: has("ls_v2") && has("stat_v2"),
        sdk,
    }
}

fn tools() -> Tools {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/tools");
    Tools {
        adb: dir.join("adb.exe"),
        scrcpy_server: dir.join("scrcpy-server"),
    }
}

const TEST_DIR: &str = "/sdcard/Download/kopru-test";

#[tokio::test]
#[ignore]
async fn sync_roundtrip_with_turkish_names() {
    let serial = serial();
    let caps = caps(&serial).await;
    let path = format!("{TEST_DIR}/çalışma ödevi ğüş.txt");
    let data: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    let none = CancellationToken::new();

    let mut s = SyncConn::open(&serial, caps.sync_v2).await.unwrap();
    let mut r = &data[..];
    let mut seen = 0;
    s.send(&path, 0o644, 1_700_000_000, &mut r, |n| seen = n, &none)
        .await
        .unwrap();
    assert_eq!(seen, data.len() as u64);

    let st = s.stat(&path).await.unwrap().expect("pushed file exists");
    assert_eq!(st.size, data.len() as u64);
    assert_eq!(st.mtime, 1_700_000_000);
    assert!(s
        .stat(&format!("{TEST_DIR}/missing"))
        .await
        .unwrap()
        .is_none());

    let list = s.list(TEST_DIR).await.unwrap();
    assert!(list
        .iter()
        .any(|e| e.name == "çalışma ödevi ğüş.txt" && e.is_file()));

    let mut back = Vec::new();
    s.recv(&path, &mut back, |_| {}, &none).await.unwrap();
    assert_eq!(back, data);

    // Reading a missing file reports the device's error text.
    let err = s
        .recv(
            &format!("{TEST_DIR}/missing"),
            &mut Vec::new(),
            |_| {},
            &none,
        )
        .await;
    assert!(err.is_err());
    s.quit().await;

    let out = adb::shell(
        &serial,
        &format!("rm -rf {}", adb::quote(TEST_DIR)),
        caps.shell_v2,
    )
    .await
    .unwrap();
    assert!(out.ok());
}

#[tokio::test]
#[ignore]
async fn shell_reports_errors() {
    let serial = serial();
    let caps = caps(&serial).await;
    let out = adb::shell(&serial, "ls /definitely/not/here", caps.shell_v2)
        .await
        .unwrap();
    if caps.shell_v2 {
        assert!(!out.ok());
        assert!(!out.error_text().is_empty());
    }
    let ok = adb::shell(&serial, "echo hi", caps.shell_v2).await.unwrap();
    assert!(ok.ok());
    assert_eq!(ok.stdout.trim(), "hi");
}

#[tokio::test]
#[ignore]
async fn lists_storage_root() {
    let serial = serial();
    let caps = caps(&serial).await;
    let items = crate::files::list(&serial, caps, "/sdcard").await.unwrap();
    assert!(
        items.iter().any(|i| i.name == "Download" && i.dir),
        "{items:?}"
    );
    let err = crate::files::list(&serial, caps, "/sdcard/no-such-folder").await;
    assert!(err.is_err());
}

#[tokio::test]
#[ignore]
async fn thumbnail_of_pushed_png() {
    let serial = serial();
    let caps = caps(&serial).await;
    let img = image::RgbImage::from_fn(800, 600, |x, y| {
        image::Rgb([(x % 255) as u8, (y % 255) as u8, 90])
    });
    let mut png = std::io::Cursor::new(Vec::new());
    img.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let png = png.into_inner();
    let path = format!("{TEST_DIR}/thumb.png");
    let mut s = SyncConn::open(&serial, caps.sync_v2).await.unwrap();
    s.send(
        &path,
        0o644,
        0,
        &mut &png[..],
        |_| {},
        &CancellationToken::new(),
    )
    .await
    .unwrap();
    s.quit().await;
    let cache = std::env::temp_dir().join("kopru-test-thumb.jpg");
    let _ = std::fs::remove_file(&cache);
    let jpeg = crate::thumbs::thumbnail(&serial, caps, &path, png.len() as u64, &cache)
        .await
        .unwrap();
    let t = image::load_from_memory(&jpeg).unwrap();
    assert_eq!((t.width(), t.height()), (320, 240));
    assert!(cache.is_file());
    let _ = adb::shell(
        &serial,
        &format!("rm -rf {}", adb::quote(TEST_DIR)),
        caps.shell_v2,
    )
    .await;
}

async fn next_out(rx: &mut tokio::sync::mpsc::Receiver<Out>, secs: u64) -> Option<Out> {
    tokio::time::timeout(Duration::from_secs(secs), rx.recv())
        .await
        .ok()
        .flatten()
}

#[tokio::test]
#[ignore]
async fn mirror_streams_video_and_accepts_input() {
    let serial = serial();
    let caps = caps(&serial).await;
    let mirrors = Arc::new(Mirrors::default());
    let clip = Arc::new(ClipboardSync::new(false));
    let info = mirror::start(
        |_| {},
        &tools(),
        mirrors.clone(),
        clip,
        &serial,
        caps,
        MirrorOptions {
            video: true,
            max_size: 1024,
            bit_rate: 4_000_000,
            max_fps: 30,
            audio: true,
            audio_codec: "opus".into(),
            stay_awake: false,
            camera: None,
        },
    )
    .await
    .expect("mirror starts");
    println!("device name: {}, audio: {:?}", info.device_name, info.audio);
    let session = mirrors.get(&info.id).unwrap();
    let mut rx = session.out_rx.lock().await.take().unwrap();

    let (mut size, mut config, mut key, mut audio_pkts, mut video_pkts) =
        (None, false, false, 0, 0);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while tokio::time::Instant::now() < deadline
        && !(key && video_pkts > 3 && (info.audio.is_none() || audio_pkts > 3))
    {
        match next_out(&mut rx, 5).await {
            Some(Out::Bin(b)) => match b[0] {
                mirror::MSG_VIDEO_SESSION => {
                    let w = u32::from_be_bytes(b[1..5].try_into().unwrap());
                    let h = u32::from_be_bytes(b[5..9].try_into().unwrap());
                    size = Some((w, h));
                }
                mirror::MSG_VIDEO => {
                    video_pkts += 1;
                    if b[1] & 1 != 0 {
                        config = true;
                        // SPS/PPS in Annex B
                        assert_eq!(&b[10..14], &[0, 0, 0, 1]);
                    }
                    if b[1] & 2 != 0 {
                        key = true;
                    }
                }
                mirror::MSG_AUDIO => audio_pkts += 1,
                k => panic!("unknown kind {k}"),
            },
            Some(Out::Text(t)) => println!("text: {t}"),
            None => break,
        }
    }
    println!("size {size:?} config {config} key {key} video {video_pkts} audio {audio_pkts}");
    let (w, h) = size.expect("session packet");
    assert!(w.max(h) <= 1024 && w > 0 && h > 0);
    assert!(config && key, "config and key frame");

    // Tap the middle of the screen, then press HOME: must not break the session.
    let pos = |x: u32, y: u32| {
        let mut p = Vec::new();
        p.extend_from_slice(&(x as i32).to_be_bytes());
        p.extend_from_slice(&(y as i32).to_be_bytes());
        p.extend_from_slice(&(w as u16).to_be_bytes());
        p.extend_from_slice(&(h as u16).to_be_bytes());
        p
    };
    for action in [0u8, 1] {
        let mut m = vec![2, action];
        m.extend_from_slice(&u64::MAX.to_be_bytes());
        m.extend(pos(w / 2, h / 2));
        m.extend_from_slice(&0xffffu16.to_be_bytes());
        m.extend_from_slice(&1u32.to_be_bytes());
        m.extend_from_slice(&(if action == 0 { 1u32 } else { 0 }).to_be_bytes());
        assert_eq!(m.len(), 32);
        session.ctrl.send(m).await.unwrap();
    }
    for action in [0u8, 1] {
        let mut m = vec![0, action];
        m.extend_from_slice(&3u32.to_be_bytes());
        m.extend_from_slice(&0u32.to_be_bytes());
        m.extend_from_slice(&0u32.to_be_bytes());
        session.ctrl.send(m).await.unwrap();
    }
    // Still streaming afterwards.
    let mut more = 0;
    let until = tokio::time::Instant::now() + Duration::from_secs(4);
    while tokio::time::Instant::now() < until {
        if let Some(Out::Bin(b)) = next_out(&mut rx, 2).await {
            if b[0] == mirror::MSG_VIDEO {
                more += 1;
            }
        }
    }
    assert!(more > 0, "video continues after input");
    assert!(!session.cancel.is_cancelled());
    session.cancel.cancel();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        mirrors.get(&info.id).is_none(),
        "session removed after stop"
    );
}

#[tokio::test]
#[ignore]
async fn control_session_clipboard_roundtrip() {
    let serial = serial();
    let caps = caps(&serial).await;
    let mirrors = Arc::new(Mirrors::default());
    let clip = Arc::new(ClipboardSync::new(false));
    let info = mirror::start(
        |_| {},
        &tools(),
        mirrors.clone(),
        clip,
        &serial,
        caps,
        MirrorOptions::control_only(),
    )
    .await
    .expect("control session starts");
    let session = mirrors.get(&info.id).unwrap();
    assert!(session.clip);
    let mut rx = session.out_rx.lock().await.take().unwrap();
    // The control-only session runs with clipboard_autosync, so the server
    // reports the clipboard only when it changes (GET_CLIPBOARD stays
    // silent). A fresh text per run makes sure it does change.
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let text = format!("Köprü test ğüşİı {stamp}");
    let text = text.as_str();
    session
        .ctrl
        .send(mirror::set_clipboard_msg(text, false, 1))
        .await
        .unwrap();
    let mut got = None;
    for _ in 0..10 {
        match next_out(&mut rx, 3).await {
            Some(Out::Text(t)) if t.contains("clipboard") => {
                got = Some(t);
                break;
            }
            Some(_) => continue,
            None => break,
        }
    }
    let got = got.expect("clipboard message");
    let v: serde_json::Value = serde_json::from_str(&got).unwrap();
    assert_eq!(v["text"], text);
    session.cancel.cancel();
}

#[tokio::test]
#[ignore]
async fn lists_apps_with_names() {
    let serial = serial();
    let caps = caps(&serial).await;
    let apps = crate::apps::list(&tools(), &serial, caps).await.unwrap();
    println!(
        "{} apps, e.g. {:?}",
        apps.len(),
        apps.iter()
            .take(3)
            .map(|a| (&a.name, &a.package, a.size))
            .collect::<Vec<_>>()
    );
    let chrome = apps
        .iter()
        .find(|a| a.package == "com.android.chrome")
        .expect("chrome listed");
    assert_eq!(chrome.name, "Chrome");
    assert!(chrome.launchable && chrome.system);
    assert!(chrome.size > 0, "size read from the APK");
    let paths = crate::apps::apk_paths(&serial, caps, "com.android.chrome")
        .await
        .unwrap();
    assert!(paths[0].ends_with(".apk"));
}

#[tokio::test]
#[ignore]
async fn reads_real_notifications() {
    let serial = serial();
    let caps = caps(&serial).await;
    let _ = adb::shell(
        &serial,
        "cmd notification post -S bigtext -t 'Köprü testi' kopru_n 'Bildirim içeriği ğüş'",
        caps.shell_v2,
    )
    .await
    .unwrap();
    let out = adb::shell(
        &serial,
        "dumpsys notification --noredact | sed -n '/Notification List:/,/Snoozed notifications:/p'",
        caps.shell_v2,
    )
    .await
    .unwrap();
    let list = crate::notify::parse(&serial, &out.stdout);
    let n = list
        .iter()
        .find(|n| n.title == "Köprü testi")
        .expect("posted notification found");
    assert_eq!(n.text, "Bildirim içeriği ğüş");
    assert_eq!(n.package, "com.android.shell");
    assert!(n.when > 1_700_000_000_000);
    let _ = adb::shell(
        &serial,
        "cmd notification cancel kopru_n 2020",
        caps.shell_v2,
    )
    .await;
}

#[tokio::test]
#[ignore]
async fn camera_session_streams() {
    let serial = serial();
    let caps = caps(&serial).await;
    let mirrors = Arc::new(Mirrors::default());
    let info = mirror::start(
        |_| {},
        &tools(),
        mirrors.clone(),
        Arc::new(ClipboardSync::new(false)),
        &serial,
        caps,
        MirrorOptions {
            video: true,
            max_size: 1280,
            bit_rate: 4_000_000,
            max_fps: 30,
            audio: false,
            audio_codec: "opus".into(),
            stay_awake: false,
            camera: Some("back".into()),
        },
    )
    .await
    .expect("camera starts");
    let session = mirrors.get(&info.id).unwrap();
    let mut rx = session.out_rx.lock().await.take().unwrap();
    let (mut size, mut key) = (None, false);
    for _ in 0..40 {
        match next_out(&mut rx, 5).await {
            Some(Out::Bin(b)) if b[0] == mirror::MSG_VIDEO_SESSION => {
                size = Some((
                    u32::from_be_bytes(b[1..5].try_into().unwrap()),
                    u32::from_be_bytes(b[5..9].try_into().unwrap()),
                ));
            }
            Some(Out::Bin(b)) if b[0] == mirror::MSG_VIDEO && b[1] & 2 != 0 => {
                key = true;
                break;
            }
            Some(Out::Text(t)) => println!("text {t}"),
            Some(_) => {}
            None => break,
        }
    }
    println!("camera size {size:?}");
    assert!(size.is_some() && key, "camera picture arrives");
    session.cancel.cancel();
}
