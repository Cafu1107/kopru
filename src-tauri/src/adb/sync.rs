//! adb file sync protocol (`sync:` service): list, stat, pull and push with
//! progress. Lengths and numbers are little-endian on the wire.

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_util::sync::CancellationToken;

use super::{open, AdbError, Result};

const MAX_CHUNK: usize = 64 * 1024;
const MAX_PATH: usize = 1024;

pub const S_IFMT: u32 = 0o170000;
pub const S_IFDIR: u32 = 0o040000;
pub const S_IFREG: u32 = 0o100000;
pub const S_IFLNK: u32 = 0o120000;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub mode: u32,
    pub size: u64,
    pub mtime: i64,
}

impl Entry {
    pub fn is_dir(&self) -> bool {
        self.mode & S_IFMT == S_IFDIR
    }
    pub fn is_link(&self) -> bool {
        self.mode & S_IFMT == S_IFLNK
    }
    pub fn is_file(&self) -> bool {
        self.mode & S_IFMT == S_IFREG
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Stat {
    pub mode: u32,
    pub size: u64,
    pub mtime: i64,
}

impl Stat {
    pub fn is_dir(&self) -> bool {
        self.mode & S_IFMT == S_IFDIR
    }
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
}
fn u64_at(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}

pub struct SyncConn {
    s: TcpStream,
    v2: bool,
}

impl SyncConn {
    /// `v2` = the device supports the `ls_v2`/`stat_v2` features (Android 8+),
    /// which carry 64-bit sizes (files over 4 GB).
    pub async fn open(serial: &str, v2: bool) -> Result<Self> {
        Ok(Self {
            s: open(serial, "sync:").await?,
            v2,
        })
    }

    async fn send_req(&mut self, id: &[u8; 4], arg: &[u8]) -> Result<()> {
        if arg.len() > MAX_PATH {
            return Err(AdbError::Fail("path is too long".into()));
        }
        let mut b = Vec::with_capacity(8 + arg.len());
        b.extend_from_slice(id);
        b.extend_from_slice(&(arg.len() as u32).to_le_bytes());
        b.extend_from_slice(arg);
        self.s.write_all(&b).await?;
        Ok(())
    }

    async fn read_id(&mut self) -> Result<[u8; 4]> {
        let mut id = [0u8; 4];
        self.s.read_exact(&mut id).await?;
        Ok(id)
    }

    async fn read_u32(&mut self) -> Result<u32> {
        let mut b = [0u8; 4];
        self.s.read_exact(&mut b).await?;
        Ok(u32::from_le_bytes(b))
    }

    /// Reads the message that follows a FAIL id.
    async fn read_fail(&mut self) -> AdbError {
        let len = match self.read_u32().await {
            Ok(n) => n as usize,
            Err(e) => return e,
        };
        let mut msg = vec![0u8; len.min(4096)];
        if let Err(e) = self.s.read_exact(&mut msg).await {
            return e.into();
        }
        AdbError::Fail(String::from_utf8_lossy(&msg).into_owned())
    }

    fn unexpected(id: &[u8; 4]) -> AdbError {
        AdbError::Protocol(format!(
            "unexpected sync id {:?}",
            String::from_utf8_lossy(id)
        ))
    }

    pub async fn list(&mut self, path: &str) -> Result<Vec<Entry>> {
        let v2 = self.v2;
        self.send_req(if v2 { b"LIS2" } else { b"LIST" }, path.as_bytes())
            .await?;
        let mut out = Vec::new();
        loop {
            let id = self.read_id().await?;
            match (&id, v2) {
                (b"DNT2", true) => {
                    let mut h = [0u8; 72];
                    self.s.read_exact(&mut h).await?;
                    let error = u32_at(&h, 0);
                    let mode = u32_at(&h, 20);
                    let size = u64_at(&h, 36);
                    let mtime = u64_at(&h, 52) as i64;
                    let name = self.read_name(u32_at(&h, 68) as usize).await?;
                    if error == 0 && name != "." && name != ".." {
                        out.push(Entry {
                            name,
                            mode,
                            size,
                            mtime,
                        });
                    }
                }
                (b"DENT", false) => {
                    let mut h = [0u8; 16];
                    self.s.read_exact(&mut h).await?;
                    let name = self.read_name(u32_at(&h, 12) as usize).await?;
                    if name != "." && name != ".." {
                        out.push(Entry {
                            name,
                            mode: u32_at(&h, 0),
                            size: u32_at(&h, 4) as u64,
                            mtime: u32_at(&h, 8) as i64,
                        });
                    }
                }
                (b"DONE", _) => {
                    let mut rest = vec![0u8; if v2 { 72 } else { 16 }];
                    self.s.read_exact(&mut rest).await?;
                    break;
                }
                (b"FAIL", _) => return Err(self.read_fail().await),
                _ => return Err(Self::unexpected(&id)),
            }
        }
        Ok(out)
    }

    async fn read_name(&mut self, len: usize) -> Result<String> {
        if len > 4096 {
            return Err(AdbError::Protocol("file name too long".into()));
        }
        let mut name = vec![0u8; len];
        self.s.read_exact(&mut name).await?;
        Ok(String::from_utf8_lossy(&name).into_owned())
    }

    /// Follows symlinks. `None` when the path does not exist.
    pub async fn stat(&mut self, path: &str) -> Result<Option<Stat>> {
        if self.v2 {
            self.send_req(b"STA2", path.as_bytes()).await?;
            let id = self.read_id().await?;
            if &id == b"FAIL" {
                return Err(self.read_fail().await);
            }
            if &id != b"STA2" {
                return Err(Self::unexpected(&id));
            }
            let mut h = [0u8; 68];
            self.s.read_exact(&mut h).await?;
            if u32_at(&h, 0) != 0 {
                return Ok(None);
            }
            Ok(Some(Stat {
                mode: u32_at(&h, 20),
                size: u64_at(&h, 36),
                mtime: u64_at(&h, 52) as i64,
            }))
        } else {
            self.send_req(b"STAT", path.as_bytes()).await?;
            let id = self.read_id().await?;
            if &id != b"STAT" {
                return Err(Self::unexpected(&id));
            }
            let mut h = [0u8; 12];
            self.s.read_exact(&mut h).await?;
            let (mode, size, mtime) = (u32_at(&h, 0), u32_at(&h, 4), u32_at(&h, 8));
            if mode == 0 && size == 0 && mtime == 0 {
                return Ok(None);
            }
            Ok(Some(Stat {
                mode,
                size: size as u64,
                mtime: mtime as i64,
            }))
        }
    }

    /// Pulls one file into `w`. After an error or cancellation the connection
    /// is out of sync and must be dropped.
    pub async fn recv<W: AsyncWrite + Unpin>(
        &mut self,
        path: &str,
        w: &mut W,
        mut progress: impl FnMut(u64),
        cancel: &CancellationToken,
    ) -> Result<u64> {
        self.send_req(b"RECV", path.as_bytes()).await?;
        let mut buf = vec![0u8; MAX_CHUNK];
        let mut total = 0u64;
        loop {
            if cancel.is_cancelled() {
                return Err(AdbError::Cancelled);
            }
            let id = self.read_id().await?;
            match &id {
                b"DATA" => {
                    let len = self.read_u32().await? as usize;
                    if len > MAX_CHUNK {
                        return Err(AdbError::Protocol("data chunk too large".into()));
                    }
                    self.s.read_exact(&mut buf[..len]).await?;
                    w.write_all(&buf[..len]).await?;
                    total += len as u64;
                    progress(total);
                }
                b"DONE" => {
                    self.read_u32().await?;
                    break;
                }
                b"FAIL" => return Err(self.read_fail().await),
                _ => return Err(Self::unexpected(&id)),
            }
        }
        w.flush().await?;
        Ok(total)
    }

    /// Pushes `r` to `path` (parent folders are created by the device).
    pub async fn send<R: AsyncRead + Unpin>(
        &mut self,
        path: &str,
        mode: u32,
        mtime: u32,
        r: &mut R,
        mut progress: impl FnMut(u64),
        cancel: &CancellationToken,
    ) -> Result<()> {
        let arg = format!("{path},{}", S_IFREG | (mode & 0o777));
        self.send_req(b"SEND", arg.as_bytes()).await?;
        let mut buf = vec![0u8; MAX_CHUNK + 8];
        let mut total = 0u64;
        loop {
            if cancel.is_cancelled() {
                return Err(AdbError::Cancelled);
            }
            let n = r.read(&mut buf[8..]).await?;
            if n == 0 {
                break;
            }
            buf[..4].copy_from_slice(b"DATA");
            buf[4..8].copy_from_slice(&(n as u32).to_le_bytes());
            if let Err(e) = self.s.write_all(&buf[..8 + n]).await {
                // The device usually explains why it hung up (no space, ...).
                return Err(self.failure_after(e).await);
            }
            total += n as u64;
            progress(total);
        }
        let mut done = [0u8; 8];
        done[..4].copy_from_slice(b"DONE");
        done[4..].copy_from_slice(&mtime.to_le_bytes());
        if let Err(e) = self.s.write_all(&done).await {
            return Err(self.failure_after(e).await);
        }
        let id = self.read_id().await?;
        match &id {
            b"OKAY" => {
                self.read_u32().await?;
                Ok(())
            }
            b"FAIL" => Err(self.read_fail().await),
            _ => Err(Self::unexpected(&id)),
        }
    }

    async fn failure_after(&mut self, e: std::io::Error) -> AdbError {
        let read = async {
            let id = self.read_id().await?;
            if &id == b"FAIL" {
                Ok::<_, AdbError>(Some(self.read_fail().await))
            } else {
                Ok(None)
            }
        };
        match tokio::time::timeout(std::time::Duration::from_millis(500), read).await {
            Ok(Ok(Some(fail))) => fail,
            _ => e.into(),
        }
    }

    pub async fn quit(mut self) {
        let _ = self.send_req(b"QUIT", b"").await;
    }
}
