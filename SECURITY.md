# Security

Köprü links a phone and a Windows PC. This page explains what it exposes, how it is protected, and how to report a problem.

## Reporting a vulnerability

Please report security problems privately through [GitHub's private vulnerability reporting](https://github.com/cankaragoz11/kopru/security/advisories/new), and do not post details in a public place. Include the Köprü version (Settings > About), the Windows version, and steps to reproduce.

Only the latest release gets security fixes.

## What Köprü exposes

| Surface | Who can reach it | Protection |
|---|---|---|
| Android connection (adb) | The phone you connect and authorize | Android's own "Allow USB debugging" prompt; Köprü talks to the local adb server only |
| Loopback bridge (`127.0.0.1`, random port) | Programs on this PC | A random token per run; requests from a browser page must also come from Köprü's own window (Origin check) |
| Wi-Fi sharing server (port 47900) | Devices on the same private network | Private IP addresses only, a 6-character pairing code (QR), at most 8 wrong codes per address per 10 minutes, and approval on the PC for every new phone. Approved phones are stored as hashed keys and can be removed at any time. Phones only see files you share. |
| Phone page in the browser | The approved phone | Strict Content Security Policy, no inline scripts, no third-party code |

Köprü sends nothing to the internet and has no accounts or telemetry.

## Files that come from a phone

- Files received over Wi-Fi sharing, copied from an Android phone, or opened from one get the Windows "downloaded from the internet" mark (Mark of the Web). SmartScreen, script hosts and Office Protected View then treat them like any download.
- Köprü never starts a program file itself (`.exe`, `.bat`, `.lnk`, `.msi`, scripts, disk images and similar). Clicking one shows it in its folder instead.
- File names from phones are cleaned before they touch the disk: no folder parts, no characters Windows forbids, no reserved device names.

## Known limits

- Wi-Fi sharing uses plain HTTP inside your local network. Use it on networks you trust (home, school), not on public Wi-Fi.
- An approved phone can send files until you remove it under Settings > Known phones or on the Wi-Fi sharing page.
- The Android connection gives the PC the same control as `adb`. Only connect phones you own, and revoke USB debugging authorizations on the phone when you stop using a PC.

## Türkçe özet

Güvenlik açığı bulursan ayrıntıları herkese açık bir yerde paylaşma; doğrudan [@cankaragoz11](https://github.com/cankaragoz11) ile iletişime geç. Köprü internete veri göndermez. Wi-Fi paylaşımına yalnızca yerel ağdaki, QR kodunu okutan ve bilgisayarda onayladığın telefonlar bağlanabilir. Telefondan gelen dosyalar Windows'ta "internetten indirildi" olarak işaretlenir. Program dosyaları Köprü'den açılmaz, klasörde gösterilir.
