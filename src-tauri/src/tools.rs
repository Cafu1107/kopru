//! The bundled Android tools (adb + scrcpy-server) and the adb server process.

use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::adb;

/// scrcpy-server version; the server refuses any other client version.
pub const SCRCPY_VERSION: &str = "5.0.1";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone)]
pub struct Tools {
    pub adb: PathBuf,
    pub scrcpy_server: PathBuf,
}

impl Tools {
    pub fn locate(app: &AppHandle) -> Result<Self, String> {
        let mut candidates = Vec::new();
        if let Ok(res) = app.path().resource_dir() {
            candidates.push(res.join("tools"));
            // `tauri dev` keeps the source layout.
            candidates.push(res.join("resources").join("tools"));
        }
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/tools"));
        for dir in candidates {
            let adb = dir.join("adb.exe");
            let server = dir.join("scrcpy-server");
            if adb.is_file() && server.is_file() {
                return Ok(Self {
                    adb,
                    scrcpy_server: server,
                });
            }
        }
        Err("bundled adb was not found; reinstall Köprü".into())
    }

    pub fn command(&self) -> tokio::process::Command {
        let mut cmd = tokio::process::Command::new(&self.adb);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.stdin(Stdio::null());
        cmd
    }

    /// Runs `adb <args>` and returns stdout + stderr.
    pub async fn run(&self, args: &[&str], timeout: Duration) -> Result<String, String> {
        let child = self
            .command()
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .output();
        let out = tokio::time::timeout(timeout, child)
            .await
            .map_err(|_| "adb did not answer in time".to_string())?
            .map_err(|e| e.to_string())?;
        let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
        text.push_str(&String::from_utf8_lossy(&out.stderr));
        Ok(text.trim().to_string())
    }

    /// Makes sure an adb server is listening. Returns true when this call
    /// started it (Köprü then stops it on exit so updates can replace adb.exe).
    pub async fn ensure_server(&self) -> Result<bool, String> {
        if adb::query("host:version").await.is_ok() {
            return Ok(false);
        }
        // stdout must not be a pipe: the forked server would inherit it and
        // keep `output()` waiting forever.
        let status = self
            .command()
            .arg("start-server")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let _ = tokio::time::timeout(Duration::from_secs(15), status).await;
        for _ in 0..40 {
            if adb::query("host:version").await.is_ok() {
                return Ok(true);
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
        Err("could not start the adb server".into())
    }
}
