// scrcpy 5.0.1 control messages (client -> phone). Layout mirrors
// app/src/control_msg.c in the scrcpy sources; all numbers are big-endian.

export const MsgType = {
  InjectKeycode: 0,
  InjectText: 1,
  InjectTouch: 2,
  InjectScroll: 3,
  BackOrScreenOn: 4,
  ExpandNotifications: 5,
  ExpandSettings: 6,
  CollapsePanels: 7,
  GetClipboard: 8,
  SetClipboard: 9,
  SetDisplayPower: 10,
  RotateDevice: 11,
  ResetVideo: 17,
  ScanFile: 22,
} as const;

export const KeyAction = { Down: 0, Up: 1 } as const;
export const MotionAction = { Down: 0, Up: 1, Move: 2, HoverMove: 7 } as const;
export const CopyKey = { None: 0, Copy: 1, Cut: 2 } as const;

export const Button = { Primary: 1, Secondary: 2, Tertiary: 4, Back: 8, Forward: 16 } as const;

/** Pointer ids with special meaning on the server (u64 -1 and -2). */
export const POINTER_MOUSE = 0xffff_ffff_ffff_ffffn;
export const POINTER_FINGER = 0xffff_ffff_ffff_fffen;

export const INJECT_TEXT_MAX = 300;
const CLIPBOARD_MAX = (1 << 18) - 14;

const encoder = new TextEncoder();

/** UTF-8 bytes of `text`, cut at a character boundary to at most `max` bytes. */
/** A control message: always a fresh ArrayBuffer-backed array, as WebSocket.send needs. */
export type Msg = Uint8Array<ArrayBuffer>;

export function utf8Prefix(text: string, max: number): Uint8Array {
  const bytes = encoder.encode(text);
  if (bytes.length <= max) return bytes;
  let end = max;
  // Continuation bytes are 10xxxxxx; back up to the start of a character.
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end);
}

export function u16fp(f: number): number {
  const v = Math.round(Math.min(1, Math.max(0, f)) * 0x10000);
  return v >= 0xffff ? 0xffff : v;
}

export function i16fp(f: number): number {
  const v = Math.round(Math.min(1, Math.max(-1, f)) * 0x8000);
  return v >= 0x7fff ? 0x7fff : v;
}

export interface Position {
  x: number;
  y: number;
  /** Size of the video frame the coordinates refer to. */
  width: number;
  height: number;
}

function writePosition(v: DataView, at: number, p: Position) {
  v.setInt32(at, Math.round(p.x));
  v.setInt32(at + 4, Math.round(p.y));
  v.setUint16(at + 8, p.width);
  v.setUint16(at + 10, p.height);
}

export function keycode(action: number, code: number, repeat = 0, metaState = 0): Msg {
  const b = new Uint8Array(14);
  const v = new DataView(b.buffer);
  b[0] = MsgType.InjectKeycode;
  b[1] = action;
  v.setUint32(2, code);
  v.setUint32(6, repeat);
  v.setUint32(10, metaState);
  return b;
}

export function injectText(text: string): Msg {
  const t = utf8Prefix(text, INJECT_TEXT_MAX);
  const b = new Uint8Array(5 + t.length);
  b[0] = MsgType.InjectText;
  new DataView(b.buffer).setUint32(1, t.length);
  b.set(t, 5);
  return b;
}

export function touch(
  action: number,
  pointerId: bigint,
  pos: Position,
  pressure: number,
  actionButton: number,
  buttons: number,
): Msg {
  const b = new Uint8Array(32);
  const v = new DataView(b.buffer);
  b[0] = MsgType.InjectTouch;
  b[1] = action;
  v.setBigUint64(2, pointerId);
  writePosition(v, 10, pos);
  v.setUint16(22, u16fp(pressure));
  v.setUint32(24, actionButton);
  v.setUint32(28, buttons);
  return b;
}

/** `hscroll`/`vscroll` in notches, positive = left/up (Android convention). */
export function scroll(pos: Position, hscroll: number, vscroll: number, buttons = 0): Msg {
  const b = new Uint8Array(21);
  const v = new DataView(b.buffer);
  b[0] = MsgType.InjectScroll;
  writePosition(v, 1, pos);
  v.setInt16(13, i16fp(hscroll / 16));
  v.setInt16(15, i16fp(vscroll / 16));
  v.setUint32(17, buttons);
  return b;
}

export function backOrScreenOn(action: number): Msg {
  return new Uint8Array([MsgType.BackOrScreenOn, action]);
}

export function simple(type: number): Msg {
  return new Uint8Array([type]);
}

export function getClipboard(copyKey: number): Msg {
  return new Uint8Array([MsgType.GetClipboard, copyKey]);
}

export function setClipboard(sequence: bigint, text: string, paste: boolean): Msg {
  const t = utf8Prefix(text, CLIPBOARD_MAX);
  const b = new Uint8Array(14 + t.length);
  const v = new DataView(b.buffer);
  b[0] = MsgType.SetClipboard;
  v.setBigUint64(1, sequence);
  b[9] = paste ? 1 : 0;
  v.setUint32(10, t.length);
  b.set(t, 14);
  return b;
}

export function displayPower(on: boolean): Msg {
  return new Uint8Array([MsgType.SetDisplayPower, on ? 1 : 0]);
}

export function scanFile(path: string): Msg {
  const t = utf8Prefix(path, 256);
  const b = new Uint8Array(5 + t.length);
  b[0] = MsgType.ScanFile;
  new DataView(b.buffer).setUint32(1, t.length);
  b.set(t, 5);
  return b;
}

// ------------------------------------------------------------------ stream

/** Bridge message kinds (first byte of binary WebSocket messages). */
export const StreamMsg = { VideoSession: 1, Video: 2, Audio: 3 } as const;

export interface MediaPacket {
  config: boolean;
  key: boolean;
  /** Presentation time in microseconds. */
  pts: number;
  data: Uint8Array;
}

export function parseMediaPacket(buf: Uint8Array): MediaPacket {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const flags = buf[1];
  return {
    config: (flags & 1) !== 0,
    key: (flags & 2) !== 0,
    pts: Number(v.getBigUint64(2)),
    data: buf.subarray(10),
  };
}

export function parseSession(buf: Uint8Array): { width: number; height: number } {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return { width: v.getUint32(1), height: v.getUint32(5) };
}
