//! Gallery thumbnails. Camera JPEGs carry a small preview in their EXIF data,
//! so reading the first ~192 KB of the file is usually enough; otherwise the
//! whole image is pulled and scaled down. Results are cached on disk.

use std::hash::{Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::{DynamicImage, ImageFormat};
use tokio_util::sync::CancellationToken;

use crate::adb::{self, quote, sync::SyncConn};
use crate::device::Caps;

const EDGE: u32 = 320;
const HEAD_BYTES: usize = 192 * 1024;
const MAX_FULL: u64 = 48 * 1024 * 1024;

pub fn cache_file(dir: &Path, serial: &str, path: &str, size: u64, mtime: i64) -> PathBuf {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (serial, path, size, mtime, EDGE).hash(&mut h);
    dir.join(format!("{:016x}.jpg", h.finish()))
}

pub async fn thumbnail(
    serial: &str,
    caps: Caps,
    path: &str,
    size: u64,
    cache: &Path,
) -> Result<Vec<u8>, String> {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let is_jpeg = ext == "jpg" || ext == "jpeg";
    if !matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp"
    ) {
        return Err("UNSUPPORTED".into());
    }

    let mut orientation = 1;
    if is_jpeg {
        let head = adb::exec(serial, &format!("head -c {HEAD_BYTES} {}", quote(path)))
            .await
            .map_err(|e| e.to_string())?;
        let exif = parse_exif(&head);
        orientation = exif.orientation;
        if let Some(t) = exif.thumbnail {
            if let Ok(img) = image::load_from_memory_with_format(t, ImageFormat::Jpeg) {
                // Tiny EXIF previews look blurry in the grid; only use decent ones.
                if img.width().max(img.height()) >= 150 {
                    return encode(orient(img, orientation), cache);
                }
            }
        }
    }
    if size > MAX_FULL {
        return Err("TOO_LARGE".into());
    }
    let mut s = SyncConn::open(serial, caps.sync_v2)
        .await
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::with_capacity(size as usize);
    s.recv(path, &mut bytes, |_| {}, &CancellationToken::new())
        .await
        .map_err(|e| e.to_string())?;
    s.quit().await;
    tokio::task::spawn_blocking(move || {
        let img = image::load_from_memory(&bytes).map_err(|e| e.to_string())?;
        Ok::<_, String>(img.thumbnail(EDGE, EDGE))
    })
    .await
    .map_err(|e| e.to_string())?
    .and_then(|img| encode(orient(img, orientation), cache))
}

fn encode(img: DynamicImage, cache: &Path) -> Result<Vec<u8>, String> {
    let img = img.thumbnail(EDGE, EDGE).to_rgb8();
    let mut out = Cursor::new(Vec::new());
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82)
        .encode_image(&img)
        .map_err(|e| e.to_string())?;
    let bytes = out.into_inner();
    if let Some(dir) = cache.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(cache, &bytes);
    Ok(bytes)
}

/// Applies an EXIF orientation (1..8).
pub fn orient(img: DynamicImage, o: u16) -> DynamicImage {
    match o {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

#[derive(Debug, Default)]
pub struct Exif<'a> {
    pub orientation: u16,
    pub thumbnail: Option<&'a [u8]>,
}

/// Finds the EXIF orientation and embedded JPEG thumbnail in a JPEG header.
pub fn parse_exif(data: &[u8]) -> Exif<'_> {
    let mut out = Exif {
        orientation: 1,
        thumbnail: None,
    };
    if data.len() < 4 || data[0] != 0xFF || data[1] != 0xD8 {
        return out;
    }
    let mut i = 2;
    while i + 4 <= data.len() {
        if data[i] != 0xFF {
            return out;
        }
        let marker = data[i + 1];
        if marker == 0xD8 || (0xD0..=0xD7).contains(&marker) || marker == 0x01 {
            i += 2;
            continue;
        }
        let len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
        if marker == 0xDA || len < 2 {
            return out; // image data starts; no EXIF before it
        }
        let seg_start = i + 4;
        let seg_end = (i + 2 + len).min(data.len());
        if marker == 0xE1
            && seg_end > seg_start + 6
            && &data[seg_start..seg_start + 6] == b"Exif\0\0"
        {
            parse_tiff(&data[seg_start + 6..seg_end], &mut out);
            return out;
        }
        i += 2 + len;
    }
    out
}

fn parse_tiff<'a>(t: &'a [u8], out: &mut Exif<'a>) {
    if t.len() < 8 {
        return;
    }
    let le = match &t[0..2] {
        b"II" => true,
        b"MM" => false,
        _ => return,
    };
    let u16_at = |o: usize| -> Option<u16> {
        let b = t.get(o..o + 2)?;
        Some(if le {
            u16::from_le_bytes([b[0], b[1]])
        } else {
            u16::from_be_bytes([b[0], b[1]])
        })
    };
    let u32_at = |o: usize| -> Option<u32> {
        let b = t.get(o..o + 4)?;
        let a = [b[0], b[1], b[2], b[3]];
        Some(if le {
            u32::from_le_bytes(a)
        } else {
            u32::from_be_bytes(a)
        })
    };
    let Some(ifd0) = u32_at(4) else { return };
    let ifd0 = ifd0 as usize;
    let Some(n0) = u16_at(ifd0) else { return };
    for k in 0..n0 as usize {
        let e = ifd0 + 2 + k * 12;
        if u16_at(e) == Some(0x0112) {
            if let Some(v) = u16_at(e + 8) {
                if (1..=8).contains(&v) {
                    out.orientation = v;
                }
            }
        }
    }
    let Some(ifd1) = u32_at(ifd0 + 2 + n0 as usize * 12) else {
        return;
    };
    let ifd1 = ifd1 as usize;
    if ifd1 == 0 {
        return;
    }
    let Some(n1) = u16_at(ifd1) else { return };
    let (mut off, mut len) = (None, None);
    for k in 0..n1 as usize {
        let e = ifd1 + 2 + k * 12;
        match u16_at(e) {
            Some(0x0201) => off = u32_at(e + 8),
            Some(0x0202) => len = u32_at(e + 8),
            _ => {}
        }
    }
    if let (Some(off), Some(len)) = (off, len) {
        let (off, len) = (off as usize, len as usize);
        if let Some(thumb) = t.get(off..off + len) {
            if thumb.starts_with(&[0xFF, 0xD8]) {
                out.thumbnail = Some(thumb);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds a JPEG header with an EXIF block (little-endian TIFF) holding an
    /// orientation tag and a thumbnail.
    fn sample(orientation: u16, thumb: &[u8]) -> Vec<u8> {
        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"II*\0");
        tiff.extend_from_slice(&8u32.to_le_bytes()); // IFD0 at 8
                                                     // IFD0: 1 entry
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&0x0112u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes()); // SHORT
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&orientation.to_le_bytes());
        tiff.extend_from_slice(&[0, 0]);
        let ifd1 = 8 + 2 + 12 + 4;
        tiff.extend_from_slice(&(ifd1 as u32).to_le_bytes());
        // IFD1: 2 entries
        tiff.extend_from_slice(&2u16.to_le_bytes());
        let thumb_off = ifd1 + 2 + 24 + 4;
        for (tag, val) in [(0x0201u16, thumb_off as u32), (0x0202, thumb.len() as u32)] {
            tiff.extend_from_slice(&tag.to_le_bytes());
            tiff.extend_from_slice(&4u16.to_le_bytes()); // LONG
            tiff.extend_from_slice(&1u32.to_le_bytes());
            tiff.extend_from_slice(&val.to_le_bytes());
        }
        tiff.extend_from_slice(&0u32.to_le_bytes());
        tiff.extend_from_slice(thumb);

        let mut app1 = b"Exif\0\0".to_vec();
        app1.extend_from_slice(&tiff);
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE1];
        jpeg.extend_from_slice(&((app1.len() + 2) as u16).to_be_bytes());
        jpeg.extend_from_slice(&app1);
        jpeg.extend_from_slice(&[0xFF, 0xDA, 0, 2]);
        jpeg
    }

    #[test]
    fn finds_orientation_and_thumbnail() {
        let thumb = [0xFF, 0xD8, 1, 2, 3, 0xFF, 0xD9];
        let data = sample(6, &thumb);
        let exif = parse_exif(&data);
        assert_eq!(exif.orientation, 6);
        assert_eq!(exif.thumbnail, Some(&thumb[..]));
    }

    #[test]
    fn tolerates_garbage() {
        assert_eq!(parse_exif(b"not a jpeg").orientation, 1);
        let mut data = sample(3, &[0xFF, 0xD8, 0xFF, 0xD9]);
        data.truncate(30);
        let exif = parse_exif(&data);
        assert!(exif.thumbnail.is_none());
    }
}
