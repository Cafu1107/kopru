//! Two-way clipboard sync between the PC and mirrored phones.
//! Phone -> PC: scrcpy-server reports phone clipboard changes.
//! PC -> phone: a small watcher notices PC clipboard changes.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::mirror::{set_clipboard_msg, Mirrors};

type TextHook = Box<dyn Fn(&str) + Send + Sync>;

pub struct ClipboardSync {
    pub enabled: AtomicBool,
    /// Last text known on both sides (prevents ping-pong).
    last: Mutex<String>,
    /// A manual copy (Ctrl+C on the phone screen) was asked for at this time.
    copy_asked: Mutex<Option<Instant>>,
    /// Tells the UI about text copied on a phone (clipboard history).
    pub on_phone_text: OnceLock<TextHook>,
}

impl ClipboardSync {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled: AtomicBool::new(enabled),
            last: Mutex::new(String::new()),
            copy_asked: Mutex::new(None),
            on_phone_text: OnceLock::new(),
        }
    }

    pub fn expect_copy(&self) {
        *self.copy_asked.lock().unwrap() = Some(Instant::now());
    }

    /// Text copied on the phone.
    pub fn phone_copied(&self, text: &str) {
        let asked = self
            .copy_asked
            .lock()
            .unwrap()
            .take()
            .is_some_and(|t| t.elapsed() < Duration::from_secs(3));
        if text.is_empty() || !(asked || self.enabled.load(Ordering::Relaxed)) {
            return;
        }
        {
            let mut last = self.last.lock().unwrap();
            // The phone reporting back what the PC just gave it: nothing new.
            if !asked && *last == text {
                return;
            }
            *last = text.to_string();
        }
        if let Some(f) = self.on_phone_text.get() {
            f(text);
        }
        let text = text.to_string();
        std::thread::spawn(move || {
            if let Ok(mut cb) = arboard::Clipboard::new() {
                let _ = cb.set_text(text);
            }
        });
    }

    /// The PC clipboard text, remembered so it is not echoed back.
    pub fn pc_text(&self) -> Option<String> {
        let text = arboard::Clipboard::new().ok()?.get_text().ok()?;
        *self.last.lock().unwrap() = text.clone();
        Some(text)
    }

    /// Watches the PC clipboard while at least one phone is mirrored.
    pub fn spawn_watcher(self: Arc<Self>, mirrors: Arc<Mirrors>) {
        std::thread::spawn(move || {
            let mut cb: Option<arboard::Clipboard> = None;
            // The first look after mirroring starts only records the current
            // text: starting a mirror must not overwrite the phone clipboard.
            let mut primed = false;
            loop {
                std::thread::sleep(Duration::from_millis(700));
                let sessions = mirrors.all();
                if sessions.is_empty() || !self.enabled.load(Ordering::Relaxed) {
                    primed = false;
                    cb = None;
                    continue;
                }
                if cb.is_none() {
                    cb = arboard::Clipboard::new().ok();
                }
                let Some(c) = cb.as_mut() else { continue };
                let Ok(text) = c.get_text() else { continue };
                let mut last = self.last.lock().unwrap();
                if !primed {
                    *last = text;
                    primed = true;
                    continue;
                }
                if text.is_empty() || *last == text {
                    continue;
                }
                *last = text.clone();
                drop(last);
                let msg = set_clipboard_msg(&text, false, 0);
                for s in sessions {
                    let _ = s.ctrl.try_send(msg.clone());
                }
            }
        });
    }
}
