import { invoke } from '@tauri-apps/api/core';

export type Connection = 'usb' | 'wifi' | 'emulator';

export interface Device {
  serial: string;
  state: string;
  connection: Connection;
  model: string;
  name: string | null;
  manufacturer: string | null;
  android: string | null;
  sdk: number | null;
  battery: number | null;
  charging: boolean | null;
  storageTotal: number | null;
  storageFree: number | null;
  screen: string | null;
  ip: string | null;
  ready: boolean;
}

export interface AppInfo {
  version: string;
  bridgePort: number;
  bridgeToken: string;
  pcName: string;
  adbError: string | null;
  saveDir: string;
}

export type Quality = 'auto' | 'fast' | 'balanced' | 'sharp';

export interface Settings {
  version: number;
  lang: string;
  theme: 'system' | 'dark' | 'light';
  saveDir: string;
  quality: Quality;
  audio: boolean;
  clipboardSync: boolean;
  stayAwake: boolean;
  sharePort: number;
  shareAutoAccept: boolean;
  phoneNotifications: boolean;
  notifyWindows: boolean;
  phones: { id: string; name: string; added: number }[];
  recentWifi: string[];
}

export interface FileItem {
  name: string;
  path: string;
  dir: boolean;
  link: boolean;
  size: number;
  mtime: number;
}

export interface MediaItem {
  path: string;
  name: string;
  size: number;
  mtime: number;
  kind: 'image' | 'video';
  album: string;
}

export interface Transfer {
  id: number;
  kind: 'pull' | 'push' | 'open' | 'install' | 'drag';
  serial: string;
  label: string;
  total: number;
  done: number;
  files: number;
  filesDone: number;
  current: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  error: string | null;
  dest: string;
  outputs: string[];
}

export interface MirrorInfo {
  id: string;
  deviceName: string;
  audio: 'opus' | 'raw' | null;
}

export interface MirrorOptions {
  video: boolean;
  maxSize: number;
  bitRate: number;
  maxFps: number;
  audio: boolean;
  audioCodec: 'opus' | 'raw';
  stayAwake: boolean;
  camera?: 'back' | 'front';
}

export interface AppItem {
  package: string;
  name: string;
  system: boolean;
  launchable: boolean;
  size: number;
  updated: number;
  apk: string;
}

export interface PhoneNotification {
  serial: string;
  key: string;
  package: string;
  title: string;
  text: string;
  when: number;
}

export interface PairStatus {
  step: 'waiting' | 'pairing' | 'connecting' | 'done' | 'error' | 'need-address';
  message: string | null;
  serial: string | null;
}

export interface ShareInfo {
  running: boolean;
  port: number;
  code: string;
  urls: string[];
  pairUrl: string | null;
  error: string | null;
}

export interface SharePhone {
  id: string;
  name: string;
  approved: boolean;
  online: boolean;
  ip: string;
}

export interface Offer {
  id: string;
  name: string;
  size: number;
}

export interface TextItem {
  id: string;
  from: string;
  text: string;
  at: number;
}

export interface Received {
  id: string;
  phone: string;
  phoneName: string;
  name: string;
  path: string;
  size: number;
  done: number;
  state: 'running' | 'done' | 'error';
}

let bridge = { port: 0, token: '' };

export function setBridge(port: number, token: string) {
  bridge = { port, token };
}

/** URL on the loopback bridge (mirror stream, thumbnails, previews). */
export function bridgeUrl(path: string, params: Record<string, string | number> = {}, ws = false): string {
  const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), t: bridge.token });
  return `${ws ? 'ws' : 'http'}://127.0.0.1:${bridge.port}${path}?${q}`;
}

export const thumbUrl = (serial: string, m: MediaItem) =>
  bridgeUrl('/thumb', { d: serial, p: m.path, s: m.size, m: m.mtime });

export const fileUrl = (serial: string, path: string) => bridgeUrl('/file', { d: serial, p: path });

/** A recent small picture of a phone's screen (home cards). */
export const screenUrl = (serial: string, n: number) => bridgeUrl('/screen', { d: serial, n });

/** A file a phone sent over Wi-Fi sharing. */
export const receivedUrl = (path: string) => bridgeUrl('/received', { p: path });

/** Saves a PNG from the camera view; returns the saved path. */
export async function saveSnap(png: Blob): Promise<string> {
  const res = await fetch(bridgeUrl('/snap'), { method: 'POST', body: png });
  if (!res.ok) throw new Error(await res.text());
  return res.text();
}

export const api = {
  appInfo: () => invoke<AppInfo>('app_info'),
  settingsGet: () => invoke<Settings>('settings_get'),
  settingsSet: (settings: Settings) => invoke<Settings>('settings_set', { settings }),
  reveal: (path: string) => invoke<void>('reveal', { path }),
  openPath: (path: string) => invoke<void>('open_path', { path }),

  devices: () => invoke<Device[]>('devices'),
  deviceRefresh: (serial: string) => invoke<Device | null>('device_refresh', { serial }),
  adbRestart: () => invoke<void>('adb_restart'),

  list: (serial: string, path: string) => invoke<FileItem[]>('fs_list', { serial, path }),
  mkdir: (serial: string, path: string) => invoke<void>('fs_mkdir', { serial, path }),
  remove: (serial: string, paths: string[]) => invoke<void>('fs_delete', { serial, paths }),
  rename: (serial: string, from: string, to: string) => invoke<void>('fs_rename', { serial, from, to }),
  gallery: (serial: string) => invoke<MediaItem[]>('gallery', { serial }),
  pull: (serial: string, paths: string[], dest?: string) => invoke<number>('pull', { serial, paths, dest: dest ?? null }),
  push: (serial: string, paths: string[], remoteDir: string) => invoke<number>('push', { serial, paths, remoteDir }),
  cancelTransfer: (id: number) => invoke<void>('transfer_cancel', { id }),
  openRemote: (serial: string, path: string, size: number, mtime: number, launch: boolean) =>
    invoke<{ id: number; name: string; path: string }>('open_remote', { serial, path, size, mtime, launch }),
  installApk: (serial: string, path: string) => invoke<number>('install_apk', { serial, path }),
  screenshot: (serial: string) => invoke<string>('screenshot', { serial }),

  mirrorStart: (serial: string, options: MirrorOptions) => invoke<MirrorInfo>('mirror_start', { serial, options }),
  mirrorStop: (id: string) => invoke<void>('mirror_stop', { id }),
  mirrorPaste: (id: string) => invoke<void>('mirror_paste', { id }),
  sendText: (serial: string, text: string, mode: 'paste' | 'clipboard' | 'share' | 'open') =>
    invoke<void>('send_text', { serial, text, mode }),
  mirrorWindow: (serial: string, title: string) => invoke<void>('mirror_window', { serial, title }),
  mirrorWindows: () => invoke<string[]>('mirror_windows'),
  appsList: (serial: string) => invoke<AppItem[]>('apps_list', { serial }),
  appAction: (serial: string, pkg: string, action: 'launch' | 'stop' | 'uninstall') =>
    invoke<void>('app_action', { serial, package: pkg, action }),
  appBackup: (serial: string, pkg: string, name: string) => invoke<number>('app_backup', { serial, package: pkg, name }),
  phoneNotifications: () => invoke<PhoneNotification[]>('phone_notifications'),
  dragPrepare: (serial: string, paths: string[]) =>
    invoke<{ files: string[]; icon: string }>('drag_prepare', { serial, paths }),

  pairQrStart: () => invoke<string>('pair_qr_start'),
  pairCancel: () => invoke<void>('pair_cancel'),
  pairCode: (addr: string, code: string) => invoke<string | null>('pair_code', { addr, code }),
  wifiConnect: (addr: string) => invoke<string>('wifi_connect', { addr }),
  wifiDisconnect: (serial: string) => invoke<void>('wifi_disconnect', { serial }),
  usbToWifi: (serial: string) => invoke<string>('usb_to_wifi', { serial }),

  shareInfo: () => invoke<ShareInfo>('share_info'),
  shareNewCode: () => invoke<ShareInfo>('share_new_code'),
  sharePhones: () => invoke<SharePhone[]>('share_phones'),
  shareDecide: (phone: string, allow: boolean) => invoke<void>('share_decide', { phone, allow }),
  shareForget: (phone: string) => invoke<void>('share_forget', { phone }),
  shareOffer: (paths: string[]) => invoke<Offer[]>('share_offer', { paths }),
  shareUnoffer: (id: string) => invoke<Offer[]>('share_unoffer', { id }),
  shareOffers: () => invoke<Offer[]>('share_offers'),
  shareTexts: () => invoke<TextItem[]>('share_texts'),
  shareSendText: (text: string) => invoke<TextItem>('share_send_text', { text }),
  shareClearTexts: () => invoke<void>('share_clear_texts'),
};
