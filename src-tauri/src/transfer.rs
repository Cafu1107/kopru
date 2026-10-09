//! Running file transfers: progress events for the UI and cancellation.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferInfo {
    pub id: u64,
    /// "pull" (phone to PC), "push" (PC to phone), "open" (temporary copy).
    pub kind: String,
    pub serial: String,
    pub label: String,
    pub total: u64,
    pub done: u64,
    pub files: u32,
    pub files_done: u32,
    pub current: String,
    /// "running" | "done" | "error" | "cancelled"
    pub state: String,
    pub error: Option<String>,
    /// Destination folder (PC path for pulls, phone path for pushes).
    pub dest: String,
    /// What was written, for "show in folder" / "open".
    pub outputs: Vec<String>,
}

#[derive(Default)]
pub struct Transfers {
    next: AtomicU64,
    running: Mutex<HashMap<u64, CancellationToken>>,
}

impl Transfers {
    pub fn start(
        self: &Arc<Self>,
        app: &AppHandle,
        kind: &str,
        serial: &str,
        label: String,
        dest: String,
    ) -> Progress {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let cancel = CancellationToken::new();
        self.running.lock().unwrap().insert(id, cancel.clone());
        let info = TransferInfo {
            id,
            kind: kind.into(),
            serial: serial.into(),
            label,
            total: 0,
            done: 0,
            files: 0,
            files_done: 0,
            current: String::new(),
            state: "running".into(),
            error: None,
            dest,
            outputs: Vec::new(),
        };
        let p = Progress {
            app: app.clone(),
            info,
            last: Instant::now() - Duration::from_secs(1),
            cancel,
            owner: self.clone(),
        };
        p.emit();
        p
    }

    pub fn cancel(&self, id: u64) {
        if let Some(c) = self.running.lock().unwrap().get(&id) {
            c.cancel();
        }
    }

    pub fn cancel_all(&self) {
        for c in self.running.lock().unwrap().values() {
            c.cancel();
        }
    }
}

pub struct Progress {
    app: AppHandle,
    pub info: TransferInfo,
    last: Instant,
    pub cancel: CancellationToken,
    owner: Arc<Transfers>,
}

impl Progress {
    pub fn id(&self) -> u64 {
        self.info.id
    }

    fn emit(&self) {
        let _ = self.app.emit("transfer", &self.info);
    }

    pub fn plan(&mut self, files: u32, total: u64) {
        self.info.files = files;
        self.info.total = total;
        self.emit();
    }

    pub fn file(&mut self, name: &str) {
        self.info.current = name.to_string();
        self.tick_force();
    }

    /// Adds bytes; emits at most ~8 times a second.
    pub fn add(&mut self, bytes: u64) {
        self.info.done += bytes;
        if self.last.elapsed() >= Duration::from_millis(120) {
            self.tick_force();
        }
    }

    pub fn file_done(&mut self) {
        self.info.files_done += 1;
    }

    fn tick_force(&mut self) {
        self.last = Instant::now();
        self.emit();
    }

    pub fn finish(mut self, result: Result<Vec<String>, String>) -> Result<Vec<String>, String> {
        self.owner.running.lock().unwrap().remove(&self.info.id);
        match &result {
            Ok(outputs) => {
                self.info.state = "done".into();
                self.info.done = self.info.total.max(self.info.done);
                self.info.outputs = outputs.clone();
            }
            Err(e) if self.cancel.is_cancelled() || e == "cancelled" => {
                self.info.state = "cancelled".into();
            }
            Err(e) => {
                self.info.state = "error".into();
                self.info.error = Some(e.clone());
            }
        }
        self.tick_force();
        result
    }
}
