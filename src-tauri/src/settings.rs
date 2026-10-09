//! User settings, stored as JSON in the app config folder.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// "tr" | "en"; empty = follow Windows.
    pub lang: String,
    /// "system" | "dark" | "light"
    pub theme: String,
    /// Where files from phones land; empty = Downloads\Köprü.
    pub save_dir: String,
    /// "auto" | "fast" | "balanced" | "sharp"
    pub quality: String,
    pub audio: bool,
    pub clipboard_sync: bool,
    pub stay_awake: bool,
    pub share_port: u16,
    pub share_auto_accept: bool,
    /// Phones approved for Wi-Fi sharing (hashed session keys).
    pub phones: Vec<KnownPhone>,
    /// Last wireless adb addresses, newest first, to reconnect quickly.
    pub recent_wifi: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownPhone {
    pub id: String,
    pub key_hash: String,
    pub name: String,
    pub added: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            lang: String::new(),
            theme: "system".into(),
            save_dir: String::new(),
            quality: "auto".into(),
            audio: true,
            clipboard_sync: true,
            stay_awake: true,
            share_port: 47900,
            share_auto_accept: false,
            phones: Vec::new(),
            recent_wifi: Vec::new(),
        }
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("settings.json"))
}

impl Settings {
    pub fn load(app: &AppHandle) -> Self {
        file(app)
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, app: &AppHandle) -> Result<(), String> {
        let p = file(app).ok_or("no config folder")?;
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = p.with_extension("json.tmp");
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
    }

    pub fn save_dir(&self, app: &AppHandle) -> PathBuf {
        if !self.save_dir.trim().is_empty() {
            return PathBuf::from(self.save_dir.trim());
        }
        app.path()
            .download_dir()
            .unwrap_or_else(|_| std::env::temp_dir())
            .join("Köprü")
    }

    pub fn remember_wifi(&mut self, addr: &str) {
        self.recent_wifi.retain(|a| a != addr);
        self.recent_wifi.insert(0, addr.to_string());
        self.recent_wifi.truncate(6);
    }
}
