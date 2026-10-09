import { create } from 'zustand';
import type { AppInfo, Device, Received, Settings, SharePhone, TextItem, Transfer } from './lib/api';
import { detectLang, translate, type Lang, type T } from './i18n';

export type Route =
  | { kind: 'connect'; tab?: 'usb' | 'wifi' }
  | { kind: 'device'; serial: string }
  | { kind: 'share' }
  | { kind: 'settings' };

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
  action?: { label: string; run: () => void };
}

interface State {
  info: AppInfo | null;
  settings: Settings | null;
  lang: Lang;
  devices: Device[];
  route: Route;
  /** The device page kept alive (its screen keeps running in the background). */
  lastDevice: string | null;
  transfers: Record<number, Transfer>;
  toasts: Toast[];
  sharePhones: SharePhone[];
  shareRequests: SharePhone[];
  received: Record<string, Received>;
  texts: TextItem[];
  phoneClips: { text: string; at: number }[];
  fullscreen: boolean;
  /** Drop target under a file being dragged in from Explorer. */
  dragOver: string | null;

  setInfo: (i: AppInfo) => void;
  setSettings: (s: Settings) => void;
  setDevices: (d: Device[]) => void;
  go: (r: Route) => void;
  upsertTransfer: (t: Transfer) => void;
  dismissTransfer: (id: number) => void;
  clearTransfers: () => void;
  toast: (kind: Toast['kind'], text: string, action?: Toast['action']) => void;
  dropToast: (id: number) => void;
  setSharePhones: (p: SharePhone[]) => void;
  addShareRequest: (p: SharePhone) => void;
  dropShareRequest: (id: string) => void;
  upsertReceived: (r: Received) => void;
  setTexts: (t: TextItem[]) => void;
  addText: (t: TextItem) => void;
  addPhoneClip: (text: string) => void;
  setFullscreen: (v: boolean) => void;
  setDragOver: (id: string | null) => void;
}

let toastId = 0;

export const useStore = create<State>((set, get) => ({
  info: null,
  settings: null,
  lang: detectLang(),
  devices: [],
  route: { kind: 'connect' },
  lastDevice: null,
  transfers: {},
  toasts: [],
  sharePhones: [],
  shareRequests: [],
  received: {},
  texts: [],
  phoneClips: [],
  fullscreen: false,
  dragOver: null,

  setInfo: (info) => set({ info }),
  setSettings: (settings) =>
    set({ settings, lang: settings.lang === 'tr' || settings.lang === 'en' ? settings.lang : detectLang() }),
  setDevices: (devices) => set({ devices }),
  go: (route) => set({ route, ...(route.kind === 'device' ? { lastDevice: route.serial } : {}) }),
  upsertTransfer: (t) => set({ transfers: { ...get().transfers, [t.id]: t } }),
  dismissTransfer: (id) => {
    const next = { ...get().transfers };
    delete next[id];
    set({ transfers: next });
  },
  clearTransfers: () =>
    set({ transfers: Object.fromEntries(Object.entries(get().transfers).filter(([, t]) => t.state === 'running')) }),
  toast: (kind, text, action) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts.slice(-3), { id, kind, text, action }] });
    setTimeout(() => get().dropToast(id), kind === 'error' ? 7000 : 4200);
  },
  dropToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setSharePhones: (sharePhones) => set({ sharePhones }),
  addShareRequest: (p) => set({ shareRequests: [...get().shareRequests.filter((r) => r.id !== p.id), p] }),
  dropShareRequest: (id) => set({ shareRequests: get().shareRequests.filter((r) => r.id !== id) }),
  upsertReceived: (r) => set({ received: { ...get().received, [r.id]: r } }),
  setTexts: (texts) => set({ texts }),
  addText: (t) => set({ texts: [t, ...get().texts.filter((x) => x.id !== t.id)].slice(0, 100) }),
  addPhoneClip: (text) => {
    const clips = get().phoneClips.filter((c) => c.text !== text);
    set({ phoneClips: [{ text, at: Date.now() }, ...clips].slice(0, 30) });
  },
  setFullscreen: (fullscreen) => set({ fullscreen }),
  setDragOver: (dragOver) => {
    if (get().dragOver !== dragOver) set({ dragOver });
  },
}));

export function useT(): T {
  const lang = useStore((s) => s.lang);
  return (key, vars) => translate(lang, key, vars);
}

/** Non-hook translator for event handlers outside React. */
export function tNow(): T {
  const lang = useStore.getState().lang;
  return (key, vars) => translate(lang, key, vars);
}

export function deviceName(d: Device): string {
  if (d.name) return d.name;
  if (d.manufacturer && d.model && !d.model.toLowerCase().startsWith(d.manufacturer.toLowerCase())) {
    return `${d.manufacturer} ${d.model}`;
  }
  return d.model || d.serial;
}
