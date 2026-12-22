# Changelog

## Unreleased

- Updated to Tauri 2.13, React 19.3, TypeScript 7, Vite 8 and Vitest 5. Rust crates: tower-http 0.7, rand 0.10, sha2 0.11, if-addrs 0.16.
- Log and file timestamps now use the `time` crate instead of `chrono`.
- Dependabot keeps npm packages, Rust crates and GitHub Actions up to date.

## 1.1.0 (2026-10-10)

A new look and six new features.

- **Redesigned app:** a dark "studio" look with frosted panels and a slim icon rail. The new **home page** shows each connected phone with its live screen, battery and free space, and buttons for Screen, Files, Gallery and Send. Drop a file on a phone card to send it. The **recent transfers** list sits under the phones.
- **Screen in its own window:** open a phone's screen in a separate small window and keep it on top if you like.
- **Phone camera:** see the phone's front or back camera on the PC. Take photos (Pictures > Köprü), record, zoom and turn on the flash (Android 12+).
- **App manager:** installed apps with their real names. Open, stop, back up as APK (Downloads > Köprü > APK) or uninstall, and install APKs from the PC.
- **Notifications on the PC:** the phone's notifications are listed in Köprü and also shown as Windows notifications. Click one to open its app on the phone. Both can be turned off in Settings.
- **Drag to the desktop:** drag files and photos from Files or Gallery straight into Explorer or onto the desktop.
- **New phone page for iPhone and other phones:**
  - Three tabs: Send, Received and Text.
  - A photo grid with progress rings and an overall progress bar. Failed uploads can be retried with one tap.
  - Received pictures open full screen so you can save them.
  - Texts appear as chat bubbles.
  - The page can be added to the home screen and opens like an app.
- The Wi-Fi sharing page shows the pairing code in large type under the QR code. The light theme uses a neutral grey.
- **Safer with files from phones:** files received or copied from a phone carry the Windows "downloaded from the internet" mark, so SmartScreen and Office Protected View check them. Köprü no longer starts program files (`.exe`, `.bat`, `.lnk` and similar) on a click; it shows them in their folder. Texts from phones are capped at 20,000 characters. See [SECURITY.md](SECURITY.md).

## 1.0.0 (2026-10-09)

First release.

- **Android screen in a window:** see the phone screen live and use it with the mouse and keyboard (Turkish characters included). Back, home and recent apps keys, volume, power, rotate, notifications, darken the phone screen while mirroring, full screen (F11).
- **Phone sound on the PC** (Android 11+), **screenshots** (Pictures > Köprü) and **screen recordings** with sound (Videos > Köprü).
- **Files:** browse the phone, copy files and folders both ways with progress and cancel, rename, delete, new folder, open on the PC. Drop files on the phone screen to put them in Downloads; drop an APK to install it.
- **Gallery:** every photo and video in Camera, Pictures, Downloads, WhatsApp and Telegram folders, newest first, with album filters, previews and multi-select download.
- **Text and clipboard:** two-way clipboard sync while the phone is connected; send text to the phone (paste into the open field, phone clipboard, share menu) and open links in the phone's browser.
- **Connections:** USB, wireless debugging with QR or pairing code (Android 11+), "Switch to Wi-Fi" for a USB-connected phone, reconnect by address.
- **Wi-Fi sharing for iPhone and any phone:** scan a QR code (or type the address and a 6-character code), approve once on the PC, then send photos, videos, files and text both ways from the phone's browser.
- Turkish and English, dark and light themes. Nothing to install on the phone.
