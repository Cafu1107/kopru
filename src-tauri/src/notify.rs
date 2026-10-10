//! Phone notifications on the PC: reads `dumpsys notification --noredact`
//! every few seconds, keeps what a person would see in the notification
//! shade (no ongoing or system entries) and reports new ones.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::adb;
use crate::device::Devices;

const FLAG_ONGOING: u32 = 0x2;
const FLAG_FOREGROUND_SERVICE: u32 = 0x40;
const FLAG_GROUP_SUMMARY: u32 = 0x200;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhoneNotification {
    pub serial: String,
    pub key: String,
    pub package: String,
    pub title: String,
    pub text: String,
    /// Post time, milliseconds since 1970.
    pub when: i64,
}

#[derive(Default)]
pub struct Notifications {
    current: Mutex<HashMap<String, Vec<PhoneNotification>>>,
}

impl Notifications {
    pub fn all(&self) -> Vec<PhoneNotification> {
        let mut v: Vec<PhoneNotification> = self
            .current
            .lock()
            .unwrap()
            .values()
            .flatten()
            .cloned()
            .collect();
        v.sort_by_key(|n| std::cmp::Reverse(n.when));
        v
    }
}

fn value_of(line: &str) -> Option<String> {
    // android.title=String (Ahmet)  /  android.text=SpannableString (Merhaba)
    let (_, rest) = line.split_once('=')?;
    let open = rest.find('(')?;
    let inner = &rest[open + 1..];
    Some(inner.strip_suffix(')').unwrap_or(inner).to_string())
}

/// Parses the "Notification List" part of `dumpsys notification --noredact`.
pub fn parse(serial: &str, text: &str) -> Vec<PhoneNotification> {
    let mut out = Vec::new();
    let mut cur: Option<(PhoneNotification, u32)> = None;
    let mut extra: Option<(&'static str, String)> = None;
    let mut push = |cur: &mut Option<(PhoneNotification, u32)>| {
        if let Some((n, flags)) = cur.take() {
            let shade = flags & (FLAG_ONGOING | FLAG_FOREGROUND_SERVICE | FLAG_GROUP_SUMMARY) == 0;
            if shade && n.package != "android" && !(n.title.is_empty() && n.text.is_empty()) {
                out.push(n);
            }
        }
    };
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("Snoozed notifications") {
            break;
        }
        if let Some(rest) = t.strip_prefix("NotificationRecord(") {
            push(&mut cur);
            let field = |name: &str| {
                rest.split_whitespace()
                    .find_map(|p| p.strip_prefix(name))
                    .unwrap_or("")
                    .trim_end_matches(':')
                    .to_string()
            };
            let flags = rest
                .split_whitespace()
                .find_map(|p| p.strip_prefix("flags=0x"))
                .and_then(|h| u32::from_str_radix(h.trim_end_matches(')'), 16).ok())
                .unwrap_or(0);
            cur = Some((
                PhoneNotification {
                    serial: serial.to_string(),
                    key: field("key="),
                    package: field("pkg="),
                    title: String::new(),
                    text: String::new(),
                    when: 0,
                },
                flags,
            ));
            continue;
        }
        let Some((n, _)) = cur.as_mut() else { continue };
        // A value that spans lines continues until its closing parenthesis.
        if let Some((which, mut acc)) = extra.take() {
            acc.push('\n');
            acc.push_str(line);
            if line.trim_end().ends_with(')') {
                let v = acc.trim_end().trim_end_matches(')').to_string();
                match which {
                    "title" => n.title = v,
                    _ => n.text = v,
                }
            } else {
                extra = Some((which, acc));
            }
            continue;
        }
        if let Some(ms) = t.strip_prefix("when=") {
            n.when = ms.parse().unwrap_or(0);
        } else if t.starts_with("android.title=")
            || t.starts_with("android.text=")
            || t.starts_with("android.bigText=")
        {
            let which: &'static str = if t.starts_with("android.title=") {
                "title"
            } else {
                "text"
            };
            if t.ends_with("=null") {
                continue;
            }
            // bigText wins over text when both exist.
            if t.starts_with("android.text=") && !n.text.is_empty() {
                continue;
            }
            match value_of(t) {
                Some(v) if t.ends_with(')') => match which {
                    "title" => n.title = v,
                    _ => n.text = v,
                },
                Some(v) => extra = Some((which, v)),
                None => {}
            }
        }
    }
    push(&mut cur);
    out
}

pub fn spawn_poller(
    app: AppHandle,
    devices: Arc<Devices>,
    store: Arc<Notifications>,
    enabled: impl Fn() -> bool + Send + 'static,
    on_new: impl Fn(&PhoneNotification) + Send + 'static,
) {
    tauri::async_runtime::spawn(async move {
        let mut seen: HashMap<String, HashSet<(String, i64)>> = HashMap::new();
        loop {
            tokio::time::sleep(Duration::from_secs(4)).await;
            if !enabled() {
                continue;
            }
            let ready: Vec<_> = devices
                .list()
                .await
                .into_iter()
                .filter(|d| d.state == "device" && d.ready)
                .collect();
            let mut changed = false;
            {
                let mut cur = store.current.lock().unwrap();
                let before = cur.len();
                cur.retain(|serial, _| ready.iter().any(|d| &d.serial == serial));
                changed |= cur.len() != before;
            }
            for d in ready {
                let Ok(caps) = devices.caps(&d.serial).await else {
                    continue;
                };
                let cmd = "dumpsys notification --noredact | sed -n '/Notification List:/,/Snoozed notifications:/p'";
                let Ok(out) = adb::shell(&d.serial, cmd, caps.shell_v2).await else {
                    continue;
                };
                let list = parse(&d.serial, &out.stdout);
                let first = !seen.contains_key(&d.serial);
                let known = seen.entry(d.serial.clone()).or_default();
                for n in &list {
                    if known.insert((n.key.clone(), n.when)) && !first {
                        on_new(n);
                    }
                }
                let mut cur = store.current.lock().unwrap();
                if cur.get(&d.serial) != Some(&list) {
                    cur.insert(d.serial.clone(), list);
                    changed = true;
                }
            }
            if changed {
                let _ = app.emit("phone-notifications", store.all());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "  Notification List:
    NotificationRecord(0x0cffc741: pkg=com.whatsapp user=UserHandle{0} id=2020 tag=x importance=3 key=0|com.whatsapp|2020|x|10123: Notification(channel=msg shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x10 color=0x00000000 vis=PRIVATE))
      notification=
            when=1791621450555
            extras={
                android.title=String (Ahmet Yılmaz)
                android.text=String (Yarın görüşürüz)
                android.bigText=SpannableString (Yarın görüşürüz
ödevi unutma)
            }
    NotificationRecord(0x0fc3ea27: pkg=com.spotify user=UserHandle{0} id=1 tag=null importance=2 key=0|com.spotify|1|null|10200: Notification(channel=play shortcut=null contentView=null vibrate=null sound=null defaults=0x0 flags=0x62 color=0x00000000 vis=PUBLIC))
      notification=
            when=1791621450000
            extras={
                android.title=String (Şarkı)
            }
    NotificationRecord(0x00c0967d: pkg=android user=UserHandle{-1} id=55 tag=null importance=2 key=-1|android|55|null|1000: Notification(channel=DEVELOPER flags=0x0 vis=PUBLIC))
            extras={
                android.title=String (USB debugging connected)
            }
  Snoozed notifications:
";

    #[test]
    fn keeps_shade_notifications_only() {
        let list = parse("s1", SAMPLE);
        assert_eq!(list.len(), 1, "{list:?}");
        let n = &list[0];
        assert_eq!(n.package, "com.whatsapp");
        assert_eq!(n.title, "Ahmet Yılmaz");
        assert_eq!(n.text, "Yarın görüşürüz\nödevi unutma");
        assert_eq!(n.when, 1791621450555);
        assert_eq!(n.key, "0|com.whatsapp|2020|x|10123");
    }
}
