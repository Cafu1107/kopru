//! Wireless adb: QR pairing (Android 11+ "Wireless debugging", the same flow
//! Android Studio uses), pairing with a 6-digit code, connecting to an
//! address, and switching a USB-connected phone to Wi-Fi.

use std::net::IpAddr;
use std::time::{Duration, Instant};

use rand::RngExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

use crate::adb;
use crate::tools::Tools;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairStatus {
    /// "waiting" | "pairing" | "connecting" | "done" | "error" | "need-address"
    pub step: String,
    pub message: Option<String>,
    pub serial: Option<String>,
}

fn emit(app: &AppHandle, step: &str, message: Option<String>, serial: Option<String>) {
    let _ = app.emit(
        "pair-status",
        PairStatus {
            step: step.into(),
            message,
            serial,
        },
    );
}

fn alnum(n: usize) -> String {
    const CHARS: &[u8] = b"abcdefghijkmnopqrstuvwxyz23456789";
    let mut rng = rand::rng();
    (0..n)
        .map(|_| CHARS[rng.random_range(0..CHARS.len())] as char)
        .collect()
}

pub struct PairQr {
    pub text: String,
    pub name: String,
    pub password: String,
}

/// The QR the phone scans in Developer options > Wireless debugging >
/// "Pair device with QR code".
pub fn new_qr() -> PairQr {
    let name = format!("kopru-{}", alnum(6));
    let password = alnum(10);
    PairQr {
        text: format!("WIFI:T:ADB;S:{name};P:{password};;"),
        name,
        password,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MdnsService {
    pub name: String,
    pub kind: String,
    pub addr: String,
}

impl MdnsService {
    fn ip(&self) -> Option<IpAddr> {
        self.addr
            .rsplit_once(':')
            .and_then(|(ip, _)| ip.parse().ok())
    }
}

pub fn parse_services(text: &str) -> Vec<MdnsService> {
    text.lines()
        .filter_map(|l| {
            let mut p = l.split_whitespace();
            let name = p.next()?.to_string();
            let kind = p.next()?.trim_end_matches('.').to_string();
            let addr = p.next()?.to_string();
            Some(MdnsService { name, kind, addr })
        })
        .collect()
}

async fn services() -> Vec<MdnsService> {
    adb::query("host:mdns:services")
        .await
        .map(|t| parse_services(&t))
        .unwrap_or_default()
}

pub async fn connect(addr: &str) -> Result<String, String> {
    let out = adb::query(&format!("host:connect:{addr}"))
        .await
        .map_err(|e| e.to_string())?;
    if out.contains("connected to") && !out.contains("failed") {
        Ok(out)
    } else {
        Err(out)
    }
}

pub async fn disconnect(serial: &str) -> Result<(), String> {
    adb::query(&format!("host:disconnect:{serial}"))
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn pair(tools: &Tools, addr: &str, secret: &str) -> Result<(), String> {
    let out = tools
        .run(&["pair", addr, secret], Duration::from_secs(30))
        .await?;
    if out.contains("Successfully paired") {
        Ok(())
    } else {
        Err(out)
    }
}

/// After pairing, the phone announces its connection port over mDNS.
async fn connect_after_pair(ip: Option<IpAddr>, cancel: &CancellationToken) -> Option<String> {
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline && !cancel.is_cancelled() {
        for s in services().await {
            if s.kind.starts_with("_adb-tls-connect")
                && (ip.is_none() || s.ip() == ip)
                && connect(&s.addr).await.is_ok()
            {
                return Some(s.addr);
            }
        }
        tokio::time::sleep(Duration::from_millis(700)).await;
    }
    None
}

pub async fn qr_flow(app: AppHandle, tools: Tools, qr: PairQr, cancel: CancellationToken) {
    if adb::query("host:mdns:check").await.is_err() {
        emit(&app, "error", Some("MDNS_UNAVAILABLE".into()), None);
        return;
    }
    emit(&app, "waiting", None, None);
    let deadline = Instant::now() + Duration::from_secs(300);
    let found = loop {
        if cancel.is_cancelled() {
            return;
        }
        if Instant::now() > deadline {
            emit(&app, "error", Some("TIMEOUT".into()), None);
            return;
        }
        if let Some(s) = services()
            .await
            .into_iter()
            .find(|s| s.name == qr.name && s.kind.starts_with("_adb-tls-pairing"))
        {
            break s;
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
    };
    emit(&app, "pairing", None, None);
    if let Err(e) = pair(&tools, &found.addr, &qr.password).await {
        emit(&app, "error", Some(e), None);
        return;
    }
    emit(&app, "connecting", None, None);
    match connect_after_pair(found.ip(), &cancel).await {
        Some(addr) => emit(&app, "done", None, Some(addr)),
        None => emit(&app, "need-address", None, None),
    }
}

/// Pairing with the 6-digit code shown under "Pair device with pairing code".
pub async fn code_flow(
    app: &AppHandle,
    tools: &Tools,
    addr: &str,
    code: &str,
) -> Result<Option<String>, String> {
    let addr = addr.trim();
    let code: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
    if code.len() != 6 {
        return Err("CODE_FORMAT".into());
    }
    emit(app, "pairing", None, None);
    pair(tools, addr, &code).await?;
    emit(app, "connecting", None, None);
    let ip = addr.rsplit_once(':').and_then(|(ip, _)| ip.parse().ok());
    Ok(connect_after_pair(ip, &CancellationToken::new()).await)
}

/// USB -> Wi-Fi (classic `adb tcpip 5555`; works on every Android version).
pub async fn usb_to_wifi(serial: &str, ip: &str) -> Result<String, String> {
    let mut s = adb::open(serial, "tcpip:5555")
        .await
        .map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    let _ = tokio::time::timeout(
        Duration::from_secs(3),
        tokio::io::AsyncReadExt::read_to_end(&mut s, &mut buf),
    )
    .await;
    let addr = format!("{ip}:5555");
    let mut last = String::new();
    for _ in 0..12 {
        tokio::time::sleep(Duration::from_millis(900)).await;
        match connect(&addr).await {
            Ok(_) => return Ok(addr),
            Err(e) => last = e,
        }
    }
    Err(last)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qr_text_format() {
        let qr = new_qr();
        assert!(qr.text.starts_with("WIFI:T:ADB;S:kopru-"));
        assert!(qr.text.ends_with(&format!(";P:{};;", qr.password)));
        assert_eq!(qr.password.len(), 10);
    }

    #[test]
    fn mdns_lines() {
        let text = "List of discovered mdns services\n\
            kopru-abc123\t_adb-tls-pairing._tcp.\t192.168.1.40:37121\n\
            adb-R5CT1-xyz\t_adb-tls-connect._tcp\t192.168.1.40:41001\n";
        let s = parse_services(text);
        let pairing = s.iter().find(|x| x.name == "kopru-abc123").unwrap();
        assert_eq!(pairing.kind, "_adb-tls-pairing._tcp");
        assert_eq!(pairing.addr, "192.168.1.40:37121");
        assert_eq!(pairing.ip(), "192.168.1.40".parse().ok());
        assert!(s.iter().any(|x| x.kind == "_adb-tls-connect._tcp"));
    }
}
