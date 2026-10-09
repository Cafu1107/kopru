// PC keyboard -> Android key codes (android.view.KeyEvent).

export const Key = {
  HOME: 3,
  BACK: 4,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  TAB: 61,
  SPACE: 62,
  ENTER: 66,
  DEL: 67,
  MENU: 82,
  PAGE_UP: 92,
  PAGE_DOWN: 93,
  ESCAPE: 111,
  FORWARD_DEL: 112,
  MOVE_HOME: 122,
  MOVE_END: 123,
  VOLUME_MUTE: 164,
  APP_SWITCH: 187,
} as const;

export const Meta = {
  SHIFT: 0x1 | 0x40,
  ALT: 0x2 | 0x10,
  CTRL: 0x1000 | 0x2000,
} as const;

const SPECIAL: Record<string, number> = {
  Enter: Key.ENTER,
  NumpadEnter: Key.ENTER,
  Backspace: Key.DEL,
  Delete: Key.FORWARD_DEL,
  Tab: Key.TAB,
  Escape: Key.ESCAPE,
  ArrowUp: Key.DPAD_UP,
  ArrowDown: Key.DPAD_DOWN,
  ArrowLeft: Key.DPAD_LEFT,
  ArrowRight: Key.DPAD_RIGHT,
  Home: Key.MOVE_HOME,
  End: Key.MOVE_END,
  PageUp: Key.PAGE_UP,
  PageDown: Key.PAGE_DOWN,
};

/** Android key code for a physical key (KeyboardEvent.code), letters and digits included. */
export function keyCodeFor(code: string): number | null {
  if (code in SPECIAL) return SPECIAL[code];
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return 29 + letter[1].charCodeAt(0) - 65; // KEYCODE_A = 29
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return 7 + Number(digit[1]); // KEYCODE_0 = 7
  if (code === 'Space') return Key.SPACE;
  return null;
}

export function metaState(e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean }): number {
  return (e.shiftKey ? Meta.SHIFT : 0) | (e.altKey ? Meta.ALT : 0) | (e.ctrlKey ? Meta.CTRL : 0);
}

/** Characters the phone can type directly; anything else goes through its clipboard. */
export function isPlainAscii(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text);
}

export type KeyIntent =
  | { kind: 'text'; text: string }
  | { kind: 'key'; code: number; meta: number }
  | { kind: 'paste' }
  | { kind: 'copy' }
  | { kind: 'cut' }
  | { kind: 'none' };

interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  altGraph: boolean;
}

/** What a key press on the phone screen should do. */
export function intentFor(e: KeyLike): KeyIntent {
  const ctrl = (e.ctrlKey || e.metaKey) && !e.altGraph;
  if (ctrl && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'v') return { kind: 'paste' };
    if (k === 'c') return { kind: 'copy' };
    if (k === 'x') return { kind: 'cut' };
  }
  const special = SPECIAL[e.code];
  if (special !== undefined) return { kind: 'key', code: special, meta: metaState({ ...e, ctrlKey: ctrl }) };
  if (ctrl || (e.altKey && !e.altGraph)) {
    const code = keyCodeFor(e.code);
    return code === null ? { kind: 'none' } : { kind: 'key', code, meta: metaState({ ...e, ctrlKey: ctrl }) };
  }
  if (e.key.length === 1 || [...e.key].length === 1) return { kind: 'text', text: e.key };
  return { kind: 'none' };
}
