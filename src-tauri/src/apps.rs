//! App manager: list, open, stop, uninstall and back up Android apps.
//! App names come from scrcpy-server's `list_apps` (it reads the labels with
//! the phone's PackageManager); sizes and dates from the APK files.

use std::collections::HashMap;
use std::time::Duration;

use serde::Serialize;
use tokio::io::AsyncReadExt;

use crate::adb::{self, quote};
use crate::device::Caps;
use crate::files::err;
use crate::tools::{Tools, SCRCPY_VERSION};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppItem {
    pub package: String,
    pub name: String,
    pub system: bool,
    /// Has a launcher icon (can be opened).
    pub launchable: bool,
    pub size: u64,
    /// Install or last update time (seconds).
    pub updated: i64,
    pub apk: String,
}

/// Parses scrcpy's app list: " * Name<pad to 30> package" (system) or
/// " - ..." (user); names longer than 30 put the package on the next line.
pub fn parse_app_list(text: &str) -> Vec<(String, String, bool)> {
    let lines: Vec<&str> = text.lines().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let system = line.starts_with(" * ");
        if !(system || line.starts_with(" - ")) {
            i += 1;
            continue;
        }
        let rest: Vec<char> = line.chars().skip(3).collect();
        // A long name puts the package alone on the next, deeply indented line.
        let wrapped = lines
            .get(i + 1)
            .is_some_and(|next| next.starts_with(&" ".repeat(30)) && !next.trim().is_empty());
        if !wrapped && rest.len() > 31 && rest[30] == ' ' {
            let name: String = rest[..30].iter().collect();
            let pkg: String = rest[31..].iter().collect();
            out.push((name.trim_end().to_string(), pkg.trim().to_string(), system));
            i += 1;
        } else {
            let name: String = rest.iter().collect();
            let pkg = lines
                .get(i + 1)
                .map(|l| l.trim().to_string())
                .unwrap_or_default();
            if !pkg.is_empty() && !pkg.contains(' ') {
                out.push((name.trim().to_string(), pkg, system));
            }
            i += 2;
        }
    }
    out
}

/// "package:/data/app/~~x/com.foo-y/base.apk=com.foo versionCode:12"
fn parse_pm_line(line: &str) -> Option<(String, String)> {
    let rest = line.trim().strip_prefix("package:")?;
    let rest = rest.split(" versionCode:").next()?;
    let (apk, pkg) = rest.rsplit_once('=')?;
    Some((pkg.to_string(), apk.to_string()))
}

async fn labels(tools: &Tools, serial: &str, caps: Caps) -> HashMap<String, (String, bool)> {
    let path = format!(
        "/data/local/tmp/kopru-list-{:06x}.jar",
        rand::random::<u32>() & 0xff_ffff
    );
    if crate::mirror::push_server(tools, serial, caps, &path)
        .await
        .is_err()
    {
        return HashMap::new();
    }
    let cmd = format!(
        "CLASSPATH={path} app_process / com.genymobile.scrcpy.Server \
         {SCRCPY_VERSION} list_apps=true log_level=info"
    );
    let Ok(mut s) = adb::open(serial, &format!("shell:{cmd}")).await else {
        return HashMap::new();
    };
    let mut out = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(40), s.read_to_end(&mut out)).await;
    parse_app_list(&String::from_utf8_lossy(&out))
        .into_iter()
        .map(|(name, pkg, system)| (pkg, (name, system)))
        .collect()
}

pub async fn list(tools: &Tools, serial: &str, caps: Caps) -> Result<Vec<AppItem>, String> {
    let names = labels(tools, serial, caps).await;
    let user = adb::shell(serial, "pm list packages -f -3", caps.shell_v2)
        .await
        .map_err(err)?;
    let mut apps: Vec<AppItem> = Vec::new();
    for line in user.stdout.lines() {
        if let Some((pkg, apk)) = parse_pm_line(line) {
            let (name, launchable) = match names.get(&pkg) {
                Some((n, _)) => (n.clone(), true),
                None => (pretty_package(&pkg), false),
            };
            apps.push(AppItem {
                package: pkg,
                name,
                system: false,
                launchable,
                size: 0,
                updated: 0,
                apk,
            });
        }
    }
    // System apps with a launcher icon (Camera, Chrome, ...).
    let all = adb::shell(serial, "pm list packages -f", caps.shell_v2)
        .await
        .map_err(err)?;
    let paths: HashMap<String, String> = all.stdout.lines().filter_map(parse_pm_line).collect();
    for (pkg, (name, system)) in &names {
        if apps.iter().any(|a| &a.package == pkg) {
            continue;
        }
        apps.push(AppItem {
            package: pkg.clone(),
            name: name.clone(),
            system: *system,
            launchable: true,
            size: 0,
            updated: 0,
            apk: paths.get(pkg).cloned().unwrap_or_default(),
        });
    }
    // Sizes and dates in one call.
    let with_apk: Vec<&AppItem> = apps.iter().filter(|a| !a.apk.is_empty()).collect();
    if !with_apk.is_empty() {
        let args: Vec<String> = with_apk.iter().map(|a| quote(&a.apk)).collect();
        let out = adb::shell(
            serial,
            &format!("stat -c '%s %Y %n' {} 2>/dev/null", args.join(" ")),
            caps.shell_v2,
        )
        .await
        .map_err(err)?;
        let mut stats: HashMap<String, (u64, i64)> = HashMap::new();
        for line in out.stdout.lines() {
            let mut parts = line.splitn(3, ' ');
            if let (Some(size), Some(time), Some(path)) = (parts.next(), parts.next(), parts.next())
            {
                stats.insert(
                    path.to_string(),
                    (size.parse().unwrap_or(0), time.parse().unwrap_or(0)),
                );
            }
        }
        for a in &mut apps {
            if let Some((size, time)) = stats.get(&a.apk) {
                a.size = *size;
                a.updated = *time;
            }
        }
    }
    apps.sort_by(|a, b| {
        a.system
            .cmp(&b.system)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(apps)
}

fn pretty_package(pkg: &str) -> String {
    let last = pkg.rsplit('.').next().unwrap_or(pkg);
    let mut c = last.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => pkg.to_string(),
    }
}

fn valid_package(pkg: &str) -> Result<(), String> {
    let ok = !pkg.is_empty()
        && pkg.len() < 256
        && pkg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_');
    if ok {
        Ok(())
    } else {
        Err("invalid package name".into())
    }
}

pub async fn launch(serial: &str, caps: Caps, pkg: &str) -> Result<(), String> {
    valid_package(pkg)?;
    let out = adb::shell(
        serial,
        &format!("monkey -p {pkg} -c android.intent.category.LAUNCHER 1"),
        caps.shell_v2,
    )
    .await
    .map_err(err)?;
    if out.stdout.contains("No activities found") {
        return Err("NOT_LAUNCHABLE".into());
    }
    Ok(())
}

pub async fn stop(serial: &str, caps: Caps, pkg: &str) -> Result<(), String> {
    valid_package(pkg)?;
    adb::shell(serial, &format!("am force-stop {pkg}"), caps.shell_v2)
        .await
        .map_err(err)
        .map(|_| ())
}

pub async fn uninstall(serial: &str, caps: Caps, pkg: &str) -> Result<(), String> {
    valid_package(pkg)?;
    let out = adb::shell(serial, &format!("pm uninstall {pkg}"), caps.shell_v2)
        .await
        .map_err(err)?;
    if out.stdout.contains("Success") {
        Ok(())
    } else {
        Err(format!("UNINSTALL_FAILED: {}", out.error_text()))
    }
}

/// All APK files of a package (base + splits).
pub async fn apk_paths(serial: &str, caps: Caps, pkg: &str) -> Result<Vec<String>, String> {
    valid_package(pkg)?;
    let out = adb::shell(serial, &format!("pm path {pkg}"), caps.shell_v2)
        .await
        .map_err(err)?;
    let paths: Vec<String> = out
        .stdout
        .lines()
        .filter_map(|l| l.trim().strip_prefix("package:").map(str::to_string))
        .collect();
    if paths.is_empty() {
        Err("NOT_FOUND".into())
    } else {
        Ok(paths)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_list_lines() {
        let text = "[server] INFO: List of apps:\n * Camera                         com.android.camera2\n \
            - A very long application name that wraps\n                                com.example.long\n \
            - Köprü Test                     com.example.kopru\n";
        let apps = parse_app_list(text);
        assert_eq!(apps.len(), 3);
        assert_eq!(
            apps[0],
            ("Camera".into(), "com.android.camera2".into(), true)
        );
        assert_eq!(
            apps[1],
            (
                "A very long application name that wraps".into(),
                "com.example.long".into(),
                false
            )
        );
        assert_eq!(
            apps[2],
            ("Köprü Test".into(), "com.example.kopru".into(), false)
        );
    }

    #[test]
    fn pm_lines() {
        assert_eq!(
            parse_pm_line("package:/data/app/~~a==/com.foo-b==/base.apk=com.foo versionCode:12"),
            Some((
                "com.foo".into(),
                "/data/app/~~a==/com.foo-b==/base.apk".into()
            ))
        );
        assert_eq!(parse_pm_line("garbage"), None);
    }

    #[test]
    fn package_validation() {
        assert!(valid_package("com.whatsapp").is_ok());
        assert!(valid_package("com.foo; rm -rf /").is_err());
    }
}
