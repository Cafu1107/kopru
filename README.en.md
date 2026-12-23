<p align="center">
  <img src="assets/logo.svg" width="96" alt="Köprü logo" />
</p>

<h1 align="center">Köprü</h1>

<p align="center">
  <b>A bridge between your phone and your PC.</b><br />
  Move files, photos, videos and text both ways. See and use your Android phone's screen from the PC.<br />
  Nothing to install on the phone. <i>Köprü</i> means "bridge" in Turkish.
</p>

<p align="center">
  <a href="https://github.com/cankaragoz11/kopru/releases/latest/download/Kopru_x64-setup.exe"><img alt="Download for Windows" src="https://img.shields.io/badge/Download%20for%20Windows-Kopru__x64--setup.exe-ff5b1f?style=for-the-badge&logo=windows&logoColor=white" /></a>
</p>

<p align="center">
  <a href="https://github.com/cankaragoz11/kopru/releases/latest"><img alt="Version 1.1.0" src="https://img.shields.io/badge/version-1.1.0-ff5b1f" /></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-1a1512" />
  <img alt="Tauri 2 + React" src="https://img.shields.io/badge/Tauri%202-React%2019-1a1512" />
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1a1512" /></a>
  <a href="README.md"><img alt="Türkçe" src="https://img.shields.io/badge/dil-Türkçe-1a1512" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/ana-sayfa.png" alt="Köprü home page: a connected phone with its live screen, battery and free space" width="880" />
</p>

## What it does

| | |
|---|---|
| **Home page** | Your connected phones stand side by side with their live screens, battery and free space. Screen, Files, Gallery and Send are one click away; drop a file on a phone to send it. |
| **Phone screen on the PC** | See your Android screen live; tap, swipe and type with mouse and keyboard (non-English characters too). Back, home, recent apps, volume, power and rotate keys. F11 for full screen. |
| **Separate window** | Open the phone screen in its own small window and keep it on top if you like. |
| **Phone camera** | See the phone's front or back camera on the PC; take and save photos, zoom, turn on the flash (Android 12+). |
| **Phone sound** | Sound from videos and music on the phone plays on the PC (Android 11+). |
| **Screenshots and recordings** | One-click screenshots (Pictures > Köprü) and screen recordings with sound (Videos > Köprü). |
| **Files** | Browse the phone, copy files and folders both ways, rename, delete. Drop files on the phone screen to put them in Downloads; drop an APK to install it. Drag files and photos out of Köprü onto the desktop or into Explorer. |
| **Gallery** | Every photo and video from Camera, Screenshots, Downloads, WhatsApp and Telegram, newest first, with album filters. Preview, multi-select, save. |
| **Apps** | Installed apps with their real names: open, stop, back up as APK (Downloads > Köprü > APK), uninstall, or install an APK from the PC. |
| **Notifications** | The phone's notifications are listed in Köprü and also shown as Windows notifications. Click one to open its app on the phone. |
| **Clipboard sync** | Copy on the PC, paste on the phone, and the other way round. |
| **Send text and links** | Paste into the open text field on the phone, put on the phone clipboard, or open a link in the phone's browser. |
| **iPhone and other phones** | Wi-Fi sharing: scan a QR code, approve once on the PC, then send and receive photos, videos, files and text from the phone's browser. Add the phone page to the home screen and it opens like an app. |

## Download

[**Kopru_x64-setup.exe**](https://github.com/cankaragoz11/kopru/releases/latest/download/Kopru_x64-setup.exe) (Windows 10/11, 64-bit). No administrator rights needed.

> The installer is not code-signed, so Windows may say **"Windows protected your PC"**. Click **More info > Run anyway**. You can check the file against the `.sha256` file on the release page.

## Connect a phone

### Android over USB (fastest)

1. On the phone, open **Settings > About phone** and tap **Build number** 7 times. Developer options appear.
2. In **Settings > System > Developer options**, turn on **USB debugging**.
3. Plug the phone in, tick **Always allow from this computer** and tap **Allow**.

You only do this once.

> On Xiaomi, Redmi and POCO, controlling the screen also needs **USB debugging (Security settings)** in Developer options.

### Android over Wi-Fi

- **Switch to Wi-Fi:** while the phone is connected by USB, press **Switch to Wi-Fi** on its page, then unplug. Works on every Android version.
- **QR code (Android 11+):** open **Connect a phone > Wireless** in Köprü. On the phone, tap **Developer options > Wireless debugging > Pair device with QR code** and scan the code.

### iPhone or any phone (from the browser)

Open **Wi-Fi sharing** in Köprü, scan the QR code with the phone camera and press **Allow** on the PC. If you cannot scan, type the address into the phone's browser and enter the 6-character code shown under the QR code. Both devices must be on the same Wi-Fi network.

The page on the phone has three tabs: **Send** (the photos and files you pick go with progress rings), **Received** (what you share from the PC) and **Text**. In Safari, **Share > Add to Home Screen** opens it like an app; the first time, type the code from the PC once.

> There is no screen control for iPhones; Apple does not allow it. File, photo, video and text transfer works.

<p align="center">
  <img src="docs/screenshots/telefon.png" alt="Phone page: photos being sent" width="260" />
  <img src="docs/screenshots/telefon-yazilar.png" alt="Phone page: texts" width="260" />
</p>

## Shortcuts on the phone screen

| | |
|---|---|
| Left click / drag | Tap / swipe |
| Right click | Back |
| Middle click | Home |
| Mouse wheel | Scroll |
| Ctrl+V | Paste the PC clipboard on the phone |
| Ctrl+C / Ctrl+X | Copy / cut the selection on the phone |
| F11 | Full screen |

## Privacy

Everything stays on your PC and local network: no account, no cloud. Android access uses the adb permission you approve on the phone. Wi-Fi sharing accepts only local-network devices that have the QR code and your approval, and serves only files you chose. That connection is plain HTTP on the local network, so use it on networks you trust (home, school). Files from phones get the Windows "downloaded from the internet" mark, and Köprü never starts program files (.exe, .bat, .lnk and similar) itself; it shows them in their folder. Details: [SECURITY.md](SECURITY.md).

## Development

<details>
<summary><b>For developers:</b> build and tests</summary>

Needs Node.js 22, Rust stable, Visual Studio C++ build tools and WebView2.

```bash
npm install
npm run tauri dev
npm test
cd src-tauri && cargo test
KOPRU_TEST_SERIAL=emulator-5554 cargo test -- --ignored --test-threads=1   # real phone or emulator
npm run tauri build
```

`scripts/fetch-tools.mjs` downloads adb and scrcpy-server from the official scrcpy release and checks their SHA-256. The design system is in [DESIGN.md](DESIGN.md), code notes in [CLAUDE.md](CLAUDE.md).

</details>

## Credits

Screen mirroring uses the phone-side server of Genymobile's open-source [scrcpy](https://github.com/Genymobile/scrcpy) (Apache-2.0); the PC side is Köprü's own code. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

[MIT](LICENSE) © 2026 cankaragoz11
