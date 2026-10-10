# Köprü

Phone <-> PC bridge for Windows: Android screen mirroring/control, files, gallery, clipboard sync over adb (nothing installed on the phone), plus browser-based Wi-Fi sharing for iPhone and any phone. Tauri 2 + React 19 + TypeScript; UI in Turkish and English.

## Layout
- `src-tauri/src/adb/` own client for the adb server protocol (host requests, `shell,v2`, `exec:`, `sync:` LIS2/STA2/RECV/SEND). No `adb.exe` calls except `start-server` and `pair`.
- `mirror.rs` scrcpy-server 5.0.1 sessions over `localabstract:` sockets (tunnel_forward). Picture sessions use `clipboard_autosync=false`; a background control-only session per phone (`clip: true`) carries clipboard sync and text sending. `clipboard.rs` watches the PC clipboard.
- `bridge.rs` loopback HTTP/WS server (random token): `/mirror/{id}` binary WS (1 session, 2 video, 3 audio packets; UI -> raw control messages), `/thumb`, `/file`, `/local/{name}` (range requests), `/rec` (recording upload).
- `share.rs` + `phone/` LAN server (port 47900) and the plain-JS phone page (embedded with `include_str!`; editing it rebuilds Rust).
- `files.rs` browse/pull/push/delete (delete guard refuses storage roots), gallery walk; `thumbs.rs` EXIF thumbnails from the first 192 KB.
- `apps.rs` app manager: real app names come from scrcpy's `list_apps=true` (its own jar push), the rest from `pm`. `notify.rs` polls `dumpsys notification --noredact` every 4 s per phone; the first poll only seeds, so old notifications never toast.
- `bridge.rs` also serves `/screen` (cached JPEG screenshots for the home cards), `/snap` (camera photos) and `/received` (files inside the save dir only).
- UI: `HomePage` (device cards on the stage plus the transfer ledger), `DevicePage` (screen or camera stage, panels stay mounted), `Popout` (the screen in its own window), `lib/dragout.ts` (drag phone files into Explorer via tauri-plugin-drag). Visual system: `src/styles.css`, direction in PRODUCT.md.
- `src/mirror/` WebCodecs video (`video.ts`), Opus/PCM audio (`audio.ts`), control messages (`protocol.ts`, matches scrcpy's own test vectors), keyboard mapping (`input.ts`), SPS rewrite (`h264.ts`), recorder.

## Commands
- `npm test` (Vitest), `npx tsc -b`, `npm run tauri dev`
- `cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings && cargo test`
- Device tests: `KOPRU_TEST_SERIAL=emulator-5554 cargo test -- --ignored --test-threads=1`
- Dev builds take `KOPRU_BROWSER_ARGS=--remote-debugging-port=9340` for CDP tests; `window.__kopruVideo` / `__kopruAudio` expose decoder counters in dev.
- The test emulator (AVD `kopru_test`, Android 14) lives in `%LOCALAPPDATA%\Android\Sdk`.

## Gotchas
- scrcpy 5 sends the 64-byte device name only after ALL sockets (video, audio, control) are accepted; reading it earlier hangs.
- WebView2's hardware H.264 decoder holds 12-16 frames before output even with `max_num_reorder_frames=0`; a still phone screen then looks frozen. Use `prefer-software` (default) and draw in the decoder callback, not requestAnimationFrame (rAF stops when the window is covered).
- With `clipboard_autosync=true` (the control-only session) scrcpy never answers GET_CLIPBOARD; it reports the clipboard only when it changes, and SET_CLIPBOARD with the text already there is a no-op. Device tests must use a fresh text per run.
- Non-ASCII typing goes through SET_CLIPBOARD with paste; pastes are async, so fast typing is batched (180 ms) or characters overwrite each other.
- The window origin (tauri.localhost / localhost:1430) differs from the bridge (127.0.0.1): `fetch` needs the CORS headers in `bridge::auth` (WS, img and video do not).
- Git Bash rewrites `/data/...` arguments for adb.exe into Windows paths; prefix with `MSYS_NO_PATHCONV=1`.
- The dev machine crashes rustc under heavy parallel builds: use `CARGO_BUILD_JOBS=2`.
- UI copy: no em/en dashes (tested); every key needs TR and EN. The phone page (`phone/app.js`) has its own TR/EN table, covered by the same test.
- Building a window inside a sync Tauri command deadlocks on Windows: `mirror_window` must stay `async`.
- A pop-out window loads the same `index.html` and learns its phone from an initialization script (`window.__KOPRU_POPOUT__`), not from the URL.
- Every scrcpy session pushes its own jar (`/data/local/tmp/kopru-<scid>.jar`) because app-list and camera sessions start while a mirror session is running.
- Camera sessions need Android 12 (sdk 31) and carry no audio; `list_apps` output wraps long names onto the next line (the package then sits on a 30-space indent).
- `selfDrag` in the store makes the window's drop handlers ignore a drag that started inside Köprü, so dropping it back on the window does not send the files to the phone again.
- Files from phones get Mark of the Web (`files::mark_from_phone`, after the final rename of every pull and upload), and anything that would run code goes through `open_or_reveal`, which shows it in Explorer instead of launching it. Keep new open/save paths on these two helpers.
- On the phone page, never use CSS `text-transform: uppercase` for file extensions: under `lang="tr"` "zip" becomes "ZİP". Uppercase in JS instead.
