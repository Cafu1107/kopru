//! Minimal client for the adb server protocol, the one `adb.exe` itself speaks
//! to its background server on 127.0.0.1:5037. Talking to the server directly
//! gives streaming transfers with progress and cancellation, and direct sockets
//! to device services (no port forwarding needed for screen mirroring).

pub mod sync;

use std::collections::HashMap;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

pub const SERVER_PORT: u16 = 5037;

#[derive(Debug, thiserror::Error)]
pub enum AdbError {
    /// The server or the device refused the request; the text comes from adb.
    #[error("{0}")]
    Fail(String),
    #[error("adb server is not running")]
    NoServer,
    #[error("cancelled")]
    Cancelled,
    #[error("adb protocol error: {0}")]
    Protocol(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, AdbError>;

pub async fn connect() -> Result<TcpStream> {
    let attempt = TcpStream::connect(("127.0.0.1", SERVER_PORT));
    match tokio::time::timeout(Duration::from_secs(3), attempt).await {
        Ok(Ok(s)) => {
            let _ = s.set_nodelay(true);
            Ok(s)
        }
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::ConnectionRefused => Err(AdbError::NoServer),
        Ok(Err(e)) => Err(e.into()),
        Err(_) => Err(AdbError::NoServer),
    }
}

async fn write_request(s: &mut TcpStream, req: &str) -> Result<()> {
    if req.len() > 0xffff {
        return Err(AdbError::Protocol("request too long".into()));
    }
    let mut buf = format!("{:04x}", req.len()).into_bytes();
    buf.extend_from_slice(req.as_bytes());
    s.write_all(&buf).await?;
    Ok(())
}

async fn read_status<R: AsyncRead + Unpin>(s: &mut R) -> Result<()> {
    let mut st = [0u8; 4];
    s.read_exact(&mut st).await?;
    match &st {
        b"OKAY" => Ok(()),
        b"FAIL" => {
            let msg = read_hex_string(s)
                .await
                .unwrap_or_else(|_| "unknown error".into());
            Err(AdbError::Fail(msg))
        }
        _ => Err(AdbError::Protocol(format!(
            "unexpected status {:?}",
            String::from_utf8_lossy(&st)
        ))),
    }
}

pub(crate) async fn read_hex_string<R: AsyncRead + Unpin>(s: &mut R) -> Result<String> {
    let mut len = [0u8; 4];
    s.read_exact(&mut len).await?;
    let len = std::str::from_utf8(&len)
        .ok()
        .and_then(|t| usize::from_str_radix(t, 16).ok())
        .ok_or_else(|| AdbError::Protocol("bad length prefix".into()))?;
    let mut buf = vec![0u8; len];
    s.read_exact(&mut buf).await?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

/// Sends a host request and returns the connection after OKAY.
pub async fn request(req: &str) -> Result<TcpStream> {
    let mut s = connect().await?;
    write_request(&mut s, req).await?;
    read_status(&mut s).await?;
    Ok(s)
}

/// Host request that answers with one length-prefixed string.
pub async fn query(req: &str) -> Result<String> {
    let mut s = request(req).await?;
    read_hex_string(&mut s).await
}

/// Opens a stream to a service on the device (`shell:…`, `sync:`,
/// `localabstract:…`).
pub async fn open(serial: &str, service: &str) -> Result<TcpStream> {
    let mut s = request(&format!("host:transport:{serial}")).await?;
    write_request(&mut s, service).await?;
    read_status(&mut s).await?;
    Ok(s)
}

/// Runs a command and returns its raw stdout (binary safe, no tty).
pub async fn exec(serial: &str, cmd: &str) -> Result<Vec<u8>> {
    let mut s = open(serial, &format!("exec:{cmd}")).await?;
    let mut out = Vec::new();
    s.read_to_end(&mut out).await?;
    Ok(out)
}

#[derive(Debug, Default)]
pub struct ShellOutput {
    pub stdout: String,
    pub stderr: String,
    /// Exit code; `None` when the device has no shell v2 (Android < 7).
    pub code: Option<u8>,
}

impl ShellOutput {
    pub fn ok(&self) -> bool {
        self.code.is_none_or(|c| c == 0)
    }

    /// The most useful error text: stderr, else stdout.
    pub fn error_text(&self) -> String {
        let e = self.stderr.trim();
        if e.is_empty() {
            self.stdout.trim().to_string()
        } else {
            e.to_string()
        }
    }
}

/// Runs a shell command. With shell v2 the exit code and stderr come back
/// separately, which gives real error messages ("Permission denied").
pub async fn shell(serial: &str, cmd: &str, v2: bool) -> Result<ShellOutput> {
    if !v2 {
        let mut s = open(serial, &format!("shell:{cmd}")).await?;
        let mut out = Vec::new();
        s.read_to_end(&mut out).await?;
        return Ok(ShellOutput {
            stdout: String::from_utf8_lossy(&out).into_owned(),
            ..Default::default()
        });
    }
    let mut s = open(serial, &format!("shell,v2,raw:{cmd}")).await?;
    let (mut out, mut err, mut code) = (Vec::new(), Vec::new(), None);
    loop {
        let mut h = [0u8; 5];
        match s.read_exact(&mut h).await {
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.into()),
        }
        let len = u32::from_le_bytes([h[1], h[2], h[3], h[4]]) as usize;
        if len > 64 << 20 {
            return Err(AdbError::Protocol("shell packet too large".into()));
        }
        let mut d = vec![0u8; len];
        s.read_exact(&mut d).await?;
        match h[0] {
            1 => out.extend_from_slice(&d),
            2 => err.extend_from_slice(&d),
            3 => {
                code = d.first().copied();
                break;
            }
            _ => {}
        }
    }
    Ok(ShellOutput {
        stdout: String::from_utf8_lossy(&out).into_owned(),
        stderr: String::from_utf8_lossy(&err).into_owned(),
        code,
    })
}

/// Quotes one argument for the device's `sh`.
pub fn quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', r"'\''"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeviceLine {
    pub serial: String,
    pub state: String,
    pub props: HashMap<String, String>,
}

/// Parses `host:devices-l` / `host:track-devices-l` output.
pub fn parse_devices(text: &str) -> Vec<DeviceLine> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let serial = parts.next()?.to_string();
            let state = parts.next()?.to_string();
            let props = parts
                .filter_map(|p| p.split_once(':'))
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            Some(DeviceLine {
                serial,
                state,
                props,
            })
        })
        .collect()
}

/// Streams the device list every time it changes, until the connection drops.
pub async fn track_devices(mut on_change: impl FnMut(Vec<DeviceLine>)) -> Result<()> {
    let mut s = request("host:track-devices-l").await?;
    loop {
        let text = read_hex_string(&mut s).await?;
        on_change(parse_devices(&text));
    }
}

pub async fn features(serial: &str) -> Result<Vec<String>> {
    let text = query(&format!("host-serial:{serial}:features")).await?;
    Ok(text.split(',').map(|s| s.trim().to_string()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_device_lines() {
        let text = "emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1\n\
                    R5CT1234ABC unauthorized usb:1-4 transport_id:2\n";
        let d = parse_devices(text);
        assert_eq!(d.len(), 2);
        assert_eq!(d[0].serial, "emulator-5554");
        assert_eq!(d[0].state, "device");
        assert_eq!(d[0].props["model"], "sdk_gphone64_x86_64");
        assert_eq!(d[1].state, "unauthorized");
        assert_eq!(d[1].props["usb"], "1-4");
    }

    #[test]
    fn quotes_for_sh() {
        assert_eq!(quote("a b"), "'a b'");
        assert_eq!(quote("it's"), r"'it'\''s'");
    }
}
