import { en } from './en';
import { tr, type TKey } from './tr';

export type Lang = 'tr' | 'en';
export type { TKey };

const dicts: Record<Lang, Record<TKey, string>> = { tr, en };

export function detectLang(): Lang {
  return navigator.language.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

export function translate(lang: Lang, key: TKey, vars?: Record<string, string | number>): string {
  let s: string = dicts[lang][key] ?? tr[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export type T = (key: TKey, vars?: Record<string, string | number>) => string;

/** Turns a backend error into a sentence for the user (details stay available). */
export function errorText(t: T, e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const map: [RegExp, TKey][] = [
    [/^DEVICE_GONE|device '.*' not found|device offline|no devices/i, 'err.deviceGone'],
    [/^DEVICE_NOT_READY|unauthorized/i, 'err.deviceNotReady'],
    [/^NOT_FOUND|No such file/i, 'err.notFound'],
    [/^EXISTS/, 'err.exists'],
    [/Permission denied|Operation not permitted|EACCES/i, 'err.permission'],
    [/No space left|ENOSPC|INSUFFICIENT_STORAGE/i, 'err.noSpace'],
    [/^INSTALL_FAILED/, 'err.install'],
    [/^NOT_A_LINK/, 'err.notLink'],
    [/^CODE_FORMAT/, 'err.codeFormat'],
    [/^TIMEOUT/, 'err.timeout'],
    [/INJECT_EVENTS/, 'mirror.injectDenied'],
    [/^SERVER_FAILED/, 'err.server'],
    [/^CLIPBOARD_EMPTY/, 'err.clipboardEmpty'],
    [/^SCREENSHOT_FAILED/, 'err.screenshot'],
    [/^NO_WIFI/, 'err.noWifi'],
    [/^MDNS_UNAVAILABLE/, 'wifi.mdns'],
    [/^RECORDING_UNSUPPORTED/, 'err.recording'],
    [/^CAMERA_UNSUPPORTED/, 'camera.unsupported'],
    [/^UNINSTALL_FAILED/, 'err.uninstall'],
    [/^NOT_LAUNCHABLE/, 'err.notLaunchable'],
    [/failed to connect|cannot connect|Connection refused|failed to authenticate/i, 'err.connect'],
    [/Failed: |pairing|Unable to start pairing|protocol fault/i, 'err.pair'],
  ];
  for (const [re, key] of map) if (re.test(raw)) return t(key);
  return raw ? `${t('err.generic')}: ${raw.slice(0, 220)}` : t('err.generic');
}
