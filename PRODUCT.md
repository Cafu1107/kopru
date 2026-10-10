# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(A Windows desktop app built with Tauri 2: the UI is React rendered in WebView2. A second surface, the phone page, is plain HTML/CSS/JS served on the local network and opened in phone browsers, mostly iPhone Safari.)

## Users

Turkish-speaking Windows PC owners with a phone nearby, starting with the maker, their family and schoolmates (inferred from the project's origin; not confirmed as the only audience). They sit at the PC and want what is on the phone (photos, videos, documents, a link, a code from a message) on the PC, or the other way round, without cables-and-drivers hassle or cloud uploads. Android owners also want to use the phone's screen from the PC while they work. Some users only have an iPhone.

## Product Purpose

Köprü ("bridge") connects a phone and a Windows PC with nothing installed on the phone. Success: a photo taken on the phone is on the PC in seconds; an Android phone can be seen and operated from the PC with low latency; text and clipboard move without thinking about it.

## Positioning

No phone app, no account, no cloud: Android works over adb (USB or wireless debugging) with Köprü's own scrcpy-protocol client; iPhone and any other phone work through a page in the phone's own browser on the local network, approved once on the PC.

## Operating Context

- Used at a desk, often for short bursts (send one photo, copy one link) and sometimes for long sessions (mirroring the phone while working, watching a phone video with its sound on the PC).
- Several devices can be present at once: an Android over USB or Wi-Fi and an iPhone in the browser.
- First run is a teaching moment: enabling Developer options and USB debugging, approving the PC on the phone, scanning a QR code.

## Capabilities and Constraints

- Android: screen mirroring and control (mouse, keyboard incl. Turkish characters), phone sound (Android 11+), screenshots, screen recording, file browser with transfers both ways, gallery, two-way clipboard sync, text/link sending, wireless pairing, APK install.
- Being added (confirmed by the user): mirror in a separate always-on-top window, app manager (list, open, stop, uninstall, back up APK), phone notifications on the PC, phone camera view with photos (Android 12+), drag files out of Köprü to the desktop/Explorer, a redesigned phone page.
- iPhone: no screen control (platform limit); files, photos, videos and text both ways via the browser page.
- UI is Turkish first, English second; every string exists in both.
- Everything is local; the Wi-Fi page is plain HTTP on the LAN.

## Brand Commitments

- Name: Köprü. Logo: an orange suspension-bridge arch over a light deck on a near-black tile (`assets/logo.svg`); the accent is "international orange" #FF5B1F.
- The user chose, for the redesign: a premium dark look (deep dark ground, soft light and color, frosted panels, large clear icons, the phone screen as the star) and a home page of device cards with quick actions, reached through a slim icon rail.
- UI copy uses no em or en dashes (enforced by a test).

## Evidence on Hand

- Real screenshots of the working app (`docs/screenshots/`) and the user's own iPhone transfer (a 9.5 MB photo and a text arrived).
- No testimonials, user counts or store presence; do not invent any.

## Product Principles

1. The phone is the subject: its screen, photos and files lead; Köprü's chrome recedes.
2. One step to the common job: sending a file or a photo is never more than one click or one drop away.
3. Teach the first connection; never make a connected user re-read instructions.
4. Local and honest: say what works on which phone (Android vs iPhone) instead of hiding limits.
5. Turkish first, plain words, no jargon in the main path (adb terms only in troubleshooting).
