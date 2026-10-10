/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as P from './mirror/protocol';
import { codecString, escapeRbsp, lowLatencyConfig, nalUnits, processSps, spsInfo, unescapeRbsp } from './mirror/h264';
import { intentFor, isPlainAscii, keyCodeFor } from './mirror/input';
import { en } from './i18n/en';
import { tr } from './i18n/tr';
import { errorText, translate } from './i18n';
import { baseName, fileKind, isUrl, joinPath, parentDir, previewable } from './lib/format';
import { optionsFor } from './ui/MirrorView';

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

// Vectors copied from scrcpy 5.0.1 app/tests/test_control_msg_serialize.c
describe('control messages match scrcpy', () => {
  it('inject keycode', () => {
    expect(hex(P.keycode(1, 66, 5, 0x41))).toBe('0001' + '00000042' + '00000005' + '00000041');
  });

  it('inject touch', () => {
    const m = P.touch(0, 0x1234567887654321n, { x: 100, y: 200, width: 1080, height: 1920 }, 1, 1, 1);
    expect(m.length).toBe(32);
    expect(hex(m)).toBe('0200' + '1234567887654321' + '00000064000000c8' + '04380780' + 'ffff' + '00000001' + '00000001');
  });

  it('inject scroll', () => {
    const m = P.scroll({ x: 260, y: 1026, width: 1080, height: 1920 }, 16, -16, 1);
    expect(hex(m)).toBe('03' + '0000010400000402' + '04380780' + '7fff' + '8000' + '00000001');
  });

  it('set clipboard', () => {
    const m = P.setClipboard(0x0102030405060708n, 'hello, world!', true);
    expect(m.length).toBe(27);
    expect(hex(m.subarray(0, 14))).toBe('09' + '0102030405060708' + '01' + '0000000d');
    expect(new TextDecoder().decode(m.subarray(14))).toBe('hello, world!');
  });

  it('inject text truncates at a character boundary', () => {
    const long = 'ğ'.repeat(200); // 2 bytes each
    const m = P.injectText(long);
    const len = new DataView(m.buffer).getUint32(1);
    expect(len).toBe(300);
    expect(new TextDecoder().decode(m.subarray(5))).toBe('ğ'.repeat(150));
    expect(P.utf8Prefix('aé', 2)).toEqual(new Uint8Array([0x61]));
  });

  it('small messages', () => {
    expect(hex(P.backOrScreenOn(0))).toBe('0400');
    expect(hex(P.getClipboard(P.CopyKey.Cut))).toBe('0802');
    expect(hex(P.displayPower(false))).toBe('0a00');
    expect(hex(P.simple(P.MsgType.ResetVideo))).toBe('11');
  });

  it('fixed point helpers clamp', () => {
    expect(P.u16fp(1)).toBe(0xffff);
    expect(P.u16fp(0)).toBe(0);
    expect(P.u16fp(0.5)).toBe(0x8000);
    expect(P.i16fp(-1)).toBe(-0x8000);
    expect(P.i16fp(2)).toBe(0x7fff);
  });
});

describe('bridge stream parsing', () => {
  it('reads session and media packets', () => {
    const s = new Uint8Array([1, 0, 0, 1, 0xcc, 0, 0, 4, 0]);
    expect(P.parseSession(s)).toEqual({ width: 460, height: 1024 });
    const m = new Uint8Array([2, 3, 0, 0, 0, 0, 0, 0, 0x30, 0x39, 9, 8, 7]);
    const p = P.parseMediaPacket(m);
    expect(p).toMatchObject({ config: true, key: true, pts: 12345 });
    expect([...p.data]).toEqual([9, 8, 7]);
  });
});

describe('h264', () => {
  // Real config packet from the Android 14 emulator (SPS + PPS).
  const config = new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x29, 0x8d, 0x68, 0, 0, 0, 1, 0x68, 0xce, 0x01]);

  it('splits NAL units', () => {
    const nals = nalUnits(config);
    expect(nals.length).toBe(2);
    expect(nals[0][0] & 0x1f).toBe(7);
    expect(nals[1][0] & 0x1f).toBe(8);
  });

  it('builds the codec string from the SPS', () => {
    expect(codecString(config)).toBe('avc1.42c029');
    expect(codecString(new Uint8Array([0, 0, 1, 0x65, 1, 2]))).toBeNull();
  });
});

describe('low-latency SPS rewrite', () => {
  const fromHex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
  // Config packets captured from the Android 14 emulator at two sizes.
  const small = fromHex('000000016742c0298d681d0207be420202020f08846a0000000168ce01a835c8');
  const large = fromHex('000000016742c02a8d680d80f1a420202020f08846a00000000168ce01a835c8');

  it('reads size and VUI from real phone SPS', () => {
    expect(spsInfo(small)).toMatchObject({ profile: 66, level: 41, width: 460, height: 1024, vui: true, bitstreamRestriction: true, maxNumReorderFrames: 0 });
    expect(spsInfo(large)).toMatchObject({ profile: 66, level: 42, width: 864, height: 1920 });
  });

  it('adds max_num_reorder_frames = 0 and keeps everything else', () => {
    // The emulator already says "no reordering"; strip that to test the rewrite.
    const noRestriction = (cfg: Uint8Array) => {
      const nals = nalUnits(cfg);
      const sps = processSps(nals[0]).info;
      expect(sps.bitstreamRestriction).toBe(true);
      return cfg;
    };
    for (const cfg of [small, large].map(noRestriction)) {
      const fixed = lowLatencyConfig(cfg);
      const before = spsInfo(cfg)!;
      const after = spsInfo(fixed)!;
      expect(after).toMatchObject({ width: before.width, height: before.height, profile: before.profile, level: before.level });
      expect(after.bitstreamRestriction).toBe(true);
      expect(after.maxNumReorderFrames).toBe(0);
      expect(after.maxDecFrameBuffering).toBeGreaterThanOrEqual(Math.max(1, before.maxNumRefFrames));
      expect(codecString(fixed)).toBe(codecString(cfg));
      // The PPS travels unchanged.
      expect([...nalUnits(fixed)[1]]).toEqual([...nalUnits(cfg)[1]]);
      // Already fixed streams are left alone.
      expect([...lowLatencyConfig(fixed)]).toEqual([...fixed]);
    }
  });

  it('copies an existing VUI bit for bit when rewriting', () => {
    for (const cfg of [small, large]) {
      const sps = nalUnits(cfg)[0];
      const rewritten = processSps(sps, true).nal!;
      // Same fields in, same bytes out (the restriction block was already 0/1).
      expect([...rewritten]).toEqual([...sps]);
    }
  });

  it('adds a VUI when the SPS has none', () => {
    // Baseline 320x240, no VUI: built bit by bit.
    const bits: number[] = [];
    const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
    const ue = (v: number) => { const x = v + 1; const len = Math.floor(Math.log2(x)); put(0, len); put(x, len + 1); };
    put(66, 8); put(0xc0, 8); put(30, 8); ue(0); ue(0); ue(2); ue(1); put(0, 1);
    ue(320 / 16 - 1); ue(240 / 16 - 1); put(1, 1); put(1, 1); put(0, 1); put(0, 1); put(1, 1);
    while (bits.length % 8) bits.push(0);
    const bytes = [0x67];
    for (let i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    const nal = new Uint8Array(bytes);
    expect(processSps(nal).info).toMatchObject({ width: 320, height: 240, vui: false });
    const fixed = processSps(nal, true).nal!;
    expect(processSps(fixed).info).toMatchObject({ width: 320, height: 240, vui: true, maxNumReorderFrames: 0, maxDecFrameBuffering: 1 });
  });

  it('round-trips emulation prevention bytes', () => {
    const raw = new Uint8Array([0, 0, 0, 0, 0, 1, 0, 0, 3, 7]);
    const esc = escapeRbsp(raw);
    expect([...esc]).toEqual([0, 0, 3, 0, 0, 3, 0, 1, 0, 0, 3, 3, 7]);
    expect([...unescapeRbsp(esc)]).toEqual([...raw]);
  });

  it('never breaks a config it cannot parse', () => {
    const junk = new Uint8Array([0, 0, 0, 1, 0x67, 0xff]);
    expect([...lowLatencyConfig(junk)]).toEqual([...junk]);
  });
});

describe('keyboard', () => {
  const base = { key: '', code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, altGraph: false };

  it('maps keys to Android key codes', () => {
    expect(keyCodeFor('KeyA')).toBe(29);
    expect(keyCodeFor('KeyZ')).toBe(54);
    expect(keyCodeFor('Digit0')).toBe(7);
    expect(keyCodeFor('Enter')).toBe(66);
    expect(keyCodeFor('F13')).toBeNull();
  });

  it('turns key presses into intents', () => {
    expect(intentFor({ ...base, key: 'a', code: 'KeyA' })).toEqual({ kind: 'text', text: 'a' });
    expect(intentFor({ ...base, key: 'ğ', code: 'BracketLeft' })).toEqual({ kind: 'text', text: 'ğ' });
    expect(intentFor({ ...base, key: 'Enter', code: 'Enter' })).toMatchObject({ kind: 'key', code: 66 });
    expect(intentFor({ ...base, key: 'v', code: 'KeyV', ctrlKey: true })).toEqual({ kind: 'paste' });
    expect(intentFor({ ...base, key: 'c', code: 'KeyC', ctrlKey: true })).toEqual({ kind: 'copy' });
    expect(intentFor({ ...base, key: 'a', code: 'KeyA', ctrlKey: true })).toMatchObject({ kind: 'key', code: 29 });
    // AltGr+Q on a Turkish keyboard types "@", it is not Ctrl+Alt+Q.
    expect(intentFor({ ...base, key: '@', code: 'KeyQ', ctrlKey: true, altKey: true, altGraph: true })).toEqual({ kind: 'text', text: '@' });
    expect(intentFor({ ...base, key: 'Shift', code: 'ShiftLeft', shiftKey: true })).toEqual({ kind: 'none' });
  });

  it('knows what the phone can type directly', () => {
    expect(isPlainAscii('Hello 123!')).toBe(true);
    expect(isPlainAscii('Köprü')).toBe(false);
  });
});

describe('i18n', () => {
  it('has every key in both languages', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
    for (const [k, v] of Object.entries(en)) expect(v.trim(), k).not.toBe('');
  });

  it('keeps placeholders in translations', () => {
    for (const k of Object.keys(tr) as (keyof typeof tr)[]) {
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
      expect(ph(en[k]), k).toBe(ph(tr[k]));
    }
  });

  it('uses no em or en dashes in UI text', () => {
    for (const v of [...Object.values(tr), ...Object.values(en)]) expect(v).not.toMatch(/[\u2013\u2014]/);
  });

  it('keeps the phone page copy complete in both languages', () => {
    const js = readFileSync('src-tauri/phone/app.js', 'utf8');
    const block = (lang: string) => js.split(`    ${lang}: {`)[1].split('\n    },')[0];
    const keys = (b: string) => [...b.matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]).sort();
    const trKeys = keys(block('tr'));
    expect(trKeys.length).toBeGreaterThan(30);
    expect(keys(block('en'))).toEqual(trKeys);
    for (const k of [...js.matchAll(/\bT\.(\w+)/g)].map((m) => m[1])) expect(trKeys, k).toContain(k);
    const html = readFileSync('src-tauri/phone/index.html', 'utf8');
    for (const k of [...html.matchAll(/data-t[pl]?="(\w+)"/g)].map((m) => m[1])) expect(trKeys, k).toContain(k);
    expect(js + html).not.toMatch(/[–—]/);
  });

  it('fills placeholders and maps backend errors', () => {
    expect(translate('tr', 'dev.battery', { n: 87 })).toBe('%87');
    expect(translate('en', 'dev.battery', { n: 87 })).toBe('87%');
    const t = (k: keyof typeof tr, v?: Record<string, string | number>) => translate('en', k, v);
    expect(errorText(t, 'DEVICE_GONE')).toBe(en['err.deviceGone']);
    expect(errorText(t, 'rm: /sdcard/x: Permission denied')).toBe(en['err.permission']);
    expect(errorText(t, 'NOT_FOUND: /sdcard/a.jpg')).toBe(en['err.notFound']);
    expect(errorText(t, 'weird')).toBe(`${en['err.generic']}: weird`);
  });
});

describe('format helpers', () => {
  it('handles phone paths', () => {
    expect(parentDir('/sdcard/DCIM/Camera')).toBe('/sdcard/DCIM');
    expect(parentDir('/sdcard')).toBe('/');
    expect(joinPath('/sdcard', 'a b')).toBe('/sdcard/a b');
    expect(baseName('C:\\Users\\pc\\photo.jpg')).toBe('photo.jpg');
    expect(baseName('/sdcard/DCIM/')).toBe('DCIM');
  });

  it('classifies files', () => {
    expect(fileKind('IMG_1.JPG')).toBe('image');
    expect(fileKind('app.apk')).toBe('apk');
    expect(fileKind('x', true)).toBe('folder');
    expect(previewable('a.heic')).toBeNull();
    expect(previewable('a.mp4')).toBe('video');
    expect(isUrl('https://example.com/a?b=1')).toBe(true);
    expect(isUrl('hello https://x.com')).toBe(false);
  });
});

describe('mirror quality', () => {
  it('picks lighter settings over Wi-Fi in automatic mode', () => {
    const usb = optionsFor('auto', false, true, true, true);
    const wifi = optionsFor('auto', true, true, true, true);
    expect(wifi.bitRate).toBeLessThan(usb.bitRate);
    expect(wifi.maxSize).toBeLessThan(usb.maxSize);
    expect(optionsFor('sharp', true, false, false, false)).toMatchObject({ maxSize: 0, audio: false, audioCodec: 'raw' });
  });
});
