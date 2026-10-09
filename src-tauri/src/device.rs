//! Keeps the list of Android devices adb can see, with friendly details
//! (name, Android version, battery, storage) for the UI.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, RwLock};

use crate::adb::{self, DeviceLine};
use crate::tools::Tools;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Connection {
    #[default]
    Usb,
    Wifi,
    Emulator,
}

impl Connection {
    pub fn of(serial: &str) -> Self {
        if serial.starts_with("emulator-") {
            Connection::Emulator
        } else if serial.contains(':') || serial.contains("._adb-tls-connect.") {
            Connection::Wifi
        } else {
            Connection::Usb
        }
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub serial: String,
    /// adb state: device, unauthorized, offline, authorizing, ...
    pub state: String,
    pub connection: Connection,
    pub model: String,
    pub name: Option<String>,
    pub manufacturer: Option<String>,
    pub android: Option<String>,
    pub sdk: Option<u32>,
    pub battery: Option<u8>,
    pub charging: Option<bool>,
    pub storage_total: Option<u64>,
    pub storage_free: Option<u64>,
    pub screen: Option<String>,
    pub ip: Option<String>,
    /// Details have been read from the device.
    pub ready: bool,
    #[serde(skip)]
    pub shell_v2: bool,
    #[serde(skip)]
    pub sync_v2: bool,
}

#[derive(Default)]
pub struct Devices {
    inner: RwLock<HashMap<String, Device>>,
}

/// What a command needs to talk to a device.
#[derive(Debug, Clone, Copy)]
pub struct Caps {
    pub shell_v2: bool,
    pub sync_v2: bool,
    pub sdk: u32,
}

impl Devices {
    pub async fn list(&self) -> Vec<Device> {
        let mut v: Vec<Device> = self.inner.read().await.values().cloned().collect();
        v.sort_by(|a, b| a.serial.cmp(&b.serial));
        v
    }

    pub async fn get(&self, serial: &str) -> Option<Device> {
        self.inner.read().await.get(serial).cloned()
    }

    pub async fn caps(&self, serial: &str) -> Result<Caps, String> {
        match self.inner.read().await.get(serial) {
            Some(d) if d.state == "device" => Ok(Caps {
                shell_v2: d.shell_v2,
                sync_v2: d.sync_v2,
                sdk: d.sdk.unwrap_or(0),
            }),
            Some(_) => Err("DEVICE_NOT_READY".into()),
            None => Err("DEVICE_GONE".into()),
        }
    }

    async fn emit(&self, app: &AppHandle) {
        let _ = app.emit("devices", self.list().await);
    }
}

pub fn spawn_tracker(app: AppHandle, devices: Arc<Devices>, tools: Tools) {
    let (tx, mut rx) = mpsc::unbounded_channel::<Vec<DeviceLine>>();

    // adb connection: restarts the server if it dies (another tool killed it).
    tauri::async_runtime::spawn(async move {
        loop {
            let tx2 = tx.clone();
            let res = adb::track_devices(move |lines| {
                let _ = tx2.send(lines);
            })
            .await;
            let _ = tx.send(Vec::new());
            if let Err(e) = res {
                eprintln!("device tracking stopped: {e}");
            }
            tokio::time::sleep(Duration::from_millis(800)).await;
            let _ = tools.ensure_server().await;
        }
    });

    let app2 = app.clone();
    let devices2 = devices.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(lines) = rx.recv().await {
            let mut fetch = Vec::new();
            {
                let mut map = devices2.inner.write().await;
                map.retain(|serial, _| lines.iter().any(|l| &l.serial == serial));
                for line in &lines {
                    let entry = map.entry(line.serial.clone()).or_insert_with(|| Device {
                        serial: line.serial.clone(),
                        connection: Connection::of(&line.serial),
                        ..Default::default()
                    });
                    let became_ready = line.state == "device" && entry.state != "device";
                    entry.state = line.state.clone();
                    if let Some(m) = line.props.get("model") {
                        entry.model = m.replace('_', " ");
                    }
                    if became_ready {
                        fetch.push(line.serial.clone());
                    }
                }
            }
            devices2.emit(&app2).await;
            for serial in fetch {
                let (app3, devices3) = (app2.clone(), devices2.clone());
                tauri::async_runtime::spawn(async move {
                    load_details(&devices3, &serial).await;
                    refresh_status(&devices3, &serial).await;
                    devices3.emit(&app3).await;
                });
            }
        }
    });

    // Battery and storage change slowly; refresh once a minute.
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            for d in devices.list().await {
                if d.state == "device" && d.ready {
                    refresh_status(&devices, &d.serial).await;
                }
            }
            devices.emit(&app).await;
        }
    });
}

fn kv(text: &str) -> HashMap<&str, &str> {
    text.lines()
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.trim(), v.trim()))
        .collect()
}

fn non_empty(v: Option<&&str>) -> Option<String> {
    v.map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "null")
        .map(str::to_string)
}

async fn load_details(devices: &Devices, serial: &str) {
    let feats = adb::features(serial).await.unwrap_or_default();
    let has = |f: &str| feats.iter().any(|x| x == f);
    let shell_v2 = has("shell_v2");
    let sync_v2 = has("ls_v2") && has("stat_v2");

    let script = "echo \"man=$(getprop ro.product.manufacturer)\"; \
        echo \"mname=$(getprop ro.product.marketname)\"; \
        echo \"rel=$(getprop ro.build.version.release)\"; \
        echo \"sdk=$(getprop ro.build.version.sdk)\"; \
        echo \"name=$(settings get global device_name 2>/dev/null)\"; \
        echo \"size=$(wm size 2>/dev/null | tail -n 1)\"";
    let out = adb::shell(serial, script, shell_v2)
        .await
        .unwrap_or_default();
    let map = kv(&out.stdout);

    let mut inner = devices.inner.write().await;
    if let Some(d) = inner.get_mut(serial) {
        d.shell_v2 = shell_v2;
        d.sync_v2 = sync_v2;
        d.manufacturer = non_empty(map.get("man")).map(|m| capitalize(&m));
        d.android = non_empty(map.get("rel"));
        d.sdk = map.get("sdk").and_then(|s| s.parse().ok());
        d.name = non_empty(map.get("name")).or_else(|| non_empty(map.get("mname")));
        d.screen = non_empty(map.get("size"))
            .and_then(|s| s.rsplit(':').next().map(|x| x.trim().to_string()));
        d.ready = true;
    }
}

pub async fn refresh_status(devices: &Devices, serial: &str) {
    let Ok(caps) = devices.caps(serial).await else {
        return;
    };
    let script = "dumpsys battery 2>/dev/null | grep -E 'level:|powered:|status:'; \
        echo \"df=$(df -k /storage/emulated/0 2>/dev/null | tail -n 1)\"; \
        echo \"ip=$(ip -f inet addr show wlan0 2>/dev/null | grep -m1 inet)\"";
    let Ok(out) = adb::shell(serial, script, caps.shell_v2).await else {
        return;
    };
    let st = parse_status(&out.stdout);
    let mut inner = devices.inner.write().await;
    if let Some(d) = inner.get_mut(serial) {
        d.battery = st.battery.or(d.battery);
        d.charging = st.charging.or(d.charging);
        d.storage_total = st.total.or(d.storage_total);
        d.storage_free = st.free.or(d.storage_free);
        d.ip = st.ip.or(d.ip.take());
    }
}

#[derive(Debug, Default, PartialEq)]
struct Status {
    battery: Option<u8>,
    charging: Option<bool>,
    total: Option<u64>,
    free: Option<u64>,
    ip: Option<String>,
}

fn parse_status(text: &str) -> Status {
    let mut st = Status::default();
    let mut powered = false;
    for line in text.lines() {
        let line = line.trim();
        if let Some(v) = line.strip_prefix("level:") {
            st.battery = v.trim().parse().ok();
        } else if line.contains("powered:") && line.ends_with("true") {
            powered = true;
        } else if let Some(v) = line.strip_prefix("status:") {
            // BatteryManager.BATTERY_STATUS_CHARGING = 2, FULL = 5
            if let Ok(n) = v.trim().parse::<u8>() {
                st.charging = Some(n == 2 || n == 5);
            }
        } else if let Some(v) = line.strip_prefix("df=") {
            let cols: Vec<&str> = v.split_whitespace().collect();
            if cols.len() >= 4 {
                st.total = cols[1].parse::<u64>().ok().map(|k| k * 1024);
                st.free = cols[3].parse::<u64>().ok().map(|k| k * 1024);
            }
        } else if let Some(v) = line.strip_prefix("ip=") {
            st.ip = v
                .split_whitespace()
                .nth(1)
                .and_then(|a| a.split('/').next())
                .map(str::to_string);
        }
    }
    if st.charging.is_none() && powered {
        st.charging = Some(true);
    }
    st
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connection_kinds() {
        assert_eq!(Connection::of("emulator-5554"), Connection::Emulator);
        assert_eq!(Connection::of("192.168.1.20:5555"), Connection::Wifi);
        assert_eq!(
            Connection::of("adb-R5CT123-AbCd._adb-tls-connect._tcp"),
            Connection::Wifi
        );
        assert_eq!(Connection::of("R5CT1234ABC"), Connection::Usb);
    }

    #[test]
    fn status_parsing() {
        let text = "  AC powered: false\n  USB powered: true\n  status: 2\n  level: 87\n\
            df=/dev/fuse 115249236 40000000 75249236 35% /storage/emulated\n\
            ip=    inet 192.168.1.44/24 brd 192.168.1.255 scope global wlan0\n";
        let st = parse_status(text);
        assert_eq!(st.battery, Some(87));
        assert_eq!(st.charging, Some(true));
        assert_eq!(st.total, Some(115249236 * 1024));
        assert_eq!(st.free, Some(75249236 * 1024));
        assert_eq!(st.ip.as_deref(), Some("192.168.1.44"));
    }
}
