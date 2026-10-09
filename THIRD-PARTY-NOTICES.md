# Third-party notices

Köprü itself is released under the MIT License (see `LICENSE`). The Windows
installer also ships the following components, unmodified, under their own
licenses.

## scrcpy-server 5.0.1

- Copyright (C) 2018 Genymobile, Copyright (C) 2018-2026 Romain Vimont
- License: Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0
- Source: https://github.com/Genymobile/scrcpy
- Use: runs on the Android phone during screen mirroring and clipboard sync.
  Köprü implements its own client for the scrcpy protocol; no scrcpy client
  code is included.

## Android Debug Bridge (adb) 37.0.1, AdbWinApi.dll, AdbWinUsbApi.dll

- Copyright (C) The Android Open Source Project
- License: Apache License 2.0
- Source: https://android.googlesource.com/platform/packages/modules/adb
- Taken from the official scrcpy 5.0.1 Windows release (SHA-256 pinned in
  `scripts/fetch-tools.mjs`).

## Fonts and icons

- Geist and Geist Mono (Vercel), SIL Open Font License 1.1
- Phosphor Icons, MIT License

## Libraries

Rust crates (tauri, tokio, axum, tower-http, image, arboard, if-addrs, rand,
sha2, chrono and their dependencies) and npm packages (react, zustand, uqr and
their dependencies) are used under the MIT and/or Apache-2.0 licenses (some
also offer BSD, Zlib or Unicode-3.0). Their full license texts are in each
package's source distribution.
