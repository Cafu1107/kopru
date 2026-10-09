export function bytes(n: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = i === 0 || v >= 100 ? 0 : v >= 10 ? 1 : 1;
  return `${v.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: digits })} ${units[i]}`;
}

export function dateTime(sec: number, lang: string): string {
  if (!sec) return '';
  const d = new Date(sec * 1000);
  const now = new Date();
  const locale = lang === 'tr' ? 'tr-TR' : 'en-US';
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
}

export function monthLabel(sec: number, lang: string): string {
  return new Date(sec * 1000).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { month: 'long', year: 'numeric' });
}

export function parentDir(path: string): string {
  const p = path.replace(/\/+$/, '');
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}

export function joinPath(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`;
}

export function baseName(path: string): string {
  const p = path.replace(/[\\/]+$/, '');
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
}

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export type FileKind = 'folder' | 'image' | 'video' | 'audio' | 'doc' | 'archive' | 'apk' | 'code' | 'file';

export function fileKind(name: string, dir = false): FileKind {
  if (dir) return 'folder';
  const e = extOf(name);
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'bmp', 'avif', 'dng'].includes(e)) return 'image';
  if (['mp4', 'mkv', 'webm', '3gp', 'mov', 'm4v', 'avi'].includes(e)) return 'video';
  if (['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac', 'amr'].includes(e)) return 'audio';
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'odt', 'rtf', 'csv', 'md'].includes(e)) return 'doc';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return 'archive';
  if (e === 'apk') return 'apk';
  if (['json', 'xml', 'html', 'js', 'css', 'log'].includes(e)) return 'code';
  return 'file';
}

/** Images the in-app viewer can show (WebView2 decodes these). */
export function previewable(name: string): 'image' | 'video' | null {
  const e = extOf(name);
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'].includes(e)) return 'image';
  if (['mp4', 'webm', 'm4v', 'mov'].includes(e)) return 'video';
  return null;
}

export function isUrl(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}
