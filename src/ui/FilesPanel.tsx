import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowClockwise,
  ArrowSquareOut,
  ArrowUp,
  CaretRight,
  Download,
  Eye,
  EyeSlash,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSimpleDashed,
  PencilSimple,
  Trash,
  UploadSimple,
  AndroidLogo,
} from '@phosphor-icons/react';
import { api, type Device, type FileItem } from '../lib/api';
import { bytes, dateTime, fileKind, joinPath, parentDir, previewable, type FileKind } from '../lib/format';
import { useDropTarget } from '../lib/drop';
import { beginDragOut } from '../lib/dragout';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Confirm, Empty, Prompt } from './kit';
import { Viewer, type ViewItem } from './Viewer';

const ROOT = '/sdcard';

const PLACES: { key: 'home' | 'download' | 'camera' | 'pictures' | 'documents' | 'music' | 'whatsapp'; path: string }[] = [
  { key: 'home', path: ROOT },
  { key: 'download', path: '/sdcard/Download' },
  { key: 'camera', path: '/sdcard/DCIM/Camera' },
  { key: 'pictures', path: '/sdcard/Pictures' },
  { key: 'documents', path: '/sdcard/Documents' },
  { key: 'music', path: '/sdcard/Music' },
  { key: 'whatsapp', path: '/sdcard/Android/media/com.whatsapp/WhatsApp/Media' },
];

export function KindIcon({ kind, size = 17 }: { kind: FileKind; size?: number }) {
  const icon = {
    folder: <Folder size={size} weight="fill" />,
    image: <FileImage size={size} />,
    video: <FileVideo size={size} />,
    audio: <FileAudio size={size} />,
    doc: <FileText size={size} />,
    archive: <FileArchive size={size} />,
    apk: <AndroidLogo size={size} />,
    code: <FileCode size={size} />,
    file: <File size={size} />,
  }[kind];
  return <div className={`ficon ${kind}`}>{icon}</div>;
}

type Dialog =
  | { kind: 'mkdir' }
  | { kind: 'rename'; item: FileItem }
  | { kind: 'delete'; items: FileItem[] }
  | null;

export function FilesPanel({ device }: { device: Device }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const transfers = useStore((s) => s.transfers);
  const dragOver = useStore((s) => s.dragOver);
  const serial = device.serial;

  const [path, setPath] = useState(ROOT);
  const [items, setItems] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [viewer, setViewer] = useState<{ items: ViewItem[]; index: number } | null>(null);
  const seq = useRef(0);
  const handled = useRef(new Set<number>());

  const load = useCallback(
    async (p: string, keepSelection = false) => {
      const my = ++seq.current;
      setLoading(true);
      setError('');
      try {
        const list = await api.list(serial, p);
        if (my !== seq.current) return;
        setItems(list);
        setPath(p);
        if (!keepSelection) {
          setSelected(new Set());
          setAnchor(null);
        }
      } catch (e) {
        if (my !== seq.current) return;
        setError(errorText(t, e));
        setPath(p);
        setItems([]);
      } finally {
        if (my === seq.current) setLoading(false);
      }
    },
    [serial, t],
  );

  useEffect(() => {
    if (device.state === 'device') void load(ROOT);
  }, [serial, device.state === 'device']); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh after something lands in (or leaves) this folder.
  useEffect(() => {
    for (const tr of Object.values(transfers)) {
      if (tr.serial !== serial || tr.state !== 'done' || handled.current.has(tr.id)) continue;
      handled.current.add(tr.id);
      if (tr.kind === 'push' && tr.dest === path) void load(path, true);
    }
  }, [transfers, serial, path, load]);

  const visible = useMemo(() => (showHidden ? items : items.filter((i) => !i.name.startsWith('.'))), [items, showHidden]);
  const selItems = visible.filter((i) => selected.has(i.path));

  const crumbs = useMemo(() => {
    const out = [{ label: t('files.root'), path: ROOT }];
    if (path.startsWith(ROOT + '/')) {
      let acc = ROOT;
      for (const part of path.slice(ROOT.length + 1).split('/')) {
        acc = joinPath(acc, part);
        out.push({ label: part, path: acc });
      }
    } else if (path !== ROOT) {
      out.push({ label: path, path });
    }
    return out;
  }, [path, t]);

  const upload = async (paths: string[]) => {
    if (!paths.length) return;
    try {
      await api.push(serial, paths, path);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  useDropTarget(`files:${serial}`, (paths) => void upload(paths));

  const pickUpload = async () => {
    const picked = await openDialog({ multiple: true, directory: false });
    if (picked) await upload(Array.isArray(picked) ? picked : [picked]);
  };

  const download = async (list: FileItem[], ask = false) => {
    if (!list.length) return;
    let dest: string | undefined;
    if (ask) {
      const d = await openDialog({ directory: true, multiple: false });
      if (!d || Array.isArray(d)) return;
      dest = d;
    }
    try {
      await api.pull(serial, list.map((i) => i.path), dest);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const openItem = async (item: FileItem) => {
    if (item.dir) {
      void load(item.path);
      return;
    }
    const kind = previewable(item.name);
    if (kind) {
      const media = visible.filter((i) => !i.dir && previewable(i.name));
      setViewer({
        items: media.map((i) => ({ path: i.path, name: i.name, size: i.size, mtime: i.mtime, kind: previewable(i.name)! })),
        index: Math.max(0, media.findIndex((i) => i.path === item.path)),
      });
      return;
    }
    try {
      await api.openRemote(serial, item.path, item.size, item.mtime, true);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const click = (e: React.MouseEvent, index: number) => {
    const item = visible[index];
    const next = new Set(e.ctrlKey || e.metaKey ? selected : []);
    if (e.shiftKey && anchor !== null) {
      const [a, b] = [Math.min(anchor, index), Math.max(anchor, index)];
      for (let i = a; i <= b; i++) next.add(visible[i].path);
    } else if ((e.ctrlKey || e.metaKey) && selected.has(item.path)) {
      next.delete(item.path);
    } else {
      next.add(item.path);
    }
    if (!e.shiftKey) setAnchor(index);
    setSelected(next);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (dialog || viewer) return;
    if (e.key === 'Delete' && selItems.length) setDialog({ kind: 'delete', items: selItems });
    else if (e.key === 'F2' && selItems.length === 1) setDialog({ kind: 'rename', item: selItems[0] });
    else if (e.key === 'Enter' && selItems.length === 1) void openItem(selItems[0]);
    else if (e.key === 'Backspace' && path !== ROOT) void load(parentDir(path));
    else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) setSelected(new Set(visible.map((i) => i.path)));
    else if (e.key === 'Escape') setSelected(new Set());
    else return;
    e.preventDefault();
  };

  const doDelete = async (list: FileItem[]) => {
    try {
      await api.remove(serial, list.map((i) => i.path));
      void load(path);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const doRename = async (item: FileItem, name: string) => {
    if (name === item.name) return;
    try {
      await api.rename(serial, item.path, joinPath(parentDir(item.path), name));
      void load(path, false);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const doMkdir = async (name: string) => {
    try {
      await api.mkdir(serial, joinPath(path, name));
      await load(path);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const folderName = crumbs[crumbs.length - 1].label;

  return (
    <div className="files" data-drop={`files:${serial}`} tabIndex={-1} onKeyDown={onKey} style={{ outline: 'none', position: 'relative' }}>
      <div className="files-bar">
        <button className="icon-btn" title={t('files.up')} disabled={path === ROOT} onClick={() => void load(parentDir(path))}>
          <ArrowUp size={17} />
        </button>
        <div className="crumbs">
          {crumbs.map((c, i) => (
            <span key={c.path} className="row" style={{ gap: 2, minWidth: 0 }}>
              {i > 0 && <CaretRight size={12} className="crumb-sep" />}
              <button className={`crumb${i === crumbs.length - 1 ? ' last' : ''}`} onClick={() => void load(c.path)} title={c.path}>
                {c.label}
              </button>
            </span>
          ))}
        </div>
        <button className={`icon-btn${showHidden ? ' on' : ''}`} title={t('files.hidden')} onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? <Eye size={17} /> : <EyeSlash size={17} />}
        </button>
        <button className="icon-btn" title={t('files.refresh')} onClick={() => void load(path, true)}>
          <ArrowClockwise size={17} />
        </button>
        <button className="icon-btn" title={t('files.newFolder')} onClick={() => setDialog({ kind: 'mkdir' })}>
          <FolderPlus size={18} />
        </button>
        <button className="btn sm primary" onClick={pickUpload}>
          <UploadSimple size={16} weight="bold" />
          {t('files.upload')}
        </button>
      </div>

      <div className="places">
        {PLACES.map((p) => (
          <button key={p.key} className={`chip${path === p.path ? ' active' : ''}`} onClick={() => void load(p.path)}>
            {t(`files.place.${p.key}`)}
          </button>
        ))}
      </div>

      <div className="ftable" onMouseDown={(e) => e.target === e.currentTarget && setSelected(new Set())}>
        <div className="frow head">
          <span />
          <span>{t('files.name')}</span>
          <span style={{ textAlign: 'right' }}>{t('files.size')}</span>
          <span className="fdate">{t('files.modified')}</span>
        </div>
        {loading && !visible.length && (
          <div className="empty">
            <div className="spinner lg" />
          </div>
        )}
        {!loading && error && (
          <Empty icon={<FolderSimpleDashed size={26} />} title={t('files.error')}>
            <span className="selectable">{error}</span>
          </Empty>
        )}
        {!loading && !error && !visible.length && (
          <Empty icon={<FolderOpen size={26} />} title={t('files.empty')}>
            {t('files.emptyHint')}
          </Empty>
        )}
        {visible.map((item, i) => (
          <div
            key={item.path}
            className={`frow${selected.has(item.path) ? ' sel' : ''}`}
            onPointerDown={(e) =>
              beginDragOut(e, serial, () => {
                // Dragging a selected row takes the whole selection along.
                const list = selected.has(item.path) ? visible.filter((v) => selected.has(v.path)) : [item];
                return { paths: list.map((v) => v.path), size: list.reduce((n, v) => n + (v.dir ? 0 : v.size), 0) };
              })
            }
            onClick={(e) => click(e, i)}
            onDoubleClick={() => void openItem(item)}
            title={item.name}
          >
            <KindIcon kind={fileKind(item.name, item.dir)} />
            <span className="fname">{item.name}</span>
            <span className="fsize">{item.dir ? '' : bytes(item.size, lang)}</span>
            <span className="fdate">{dateTime(item.mtime, lang)}</span>
          </div>
        ))}
      </div>

      {selItems.length > 0 && (
        <div className="selbar">
          <span className="muted" style={{ fontWeight: 560, marginRight: 6 }}>
            {t('files.selected', { n: selItems.length })}
          </span>
          <button className="btn sm primary" onClick={() => void download(selItems)}>
            <Download size={16} weight="bold" />
            {t('files.download')}
          </button>
          <button className="btn sm ghost" onClick={() => void download(selItems, true)}>
            {t('files.downloadTo')}
          </button>
          {selItems.length === 1 && !selItems[0].dir && (
            <button className="btn sm ghost" onClick={() => void api.openRemote(serial, selItems[0].path, selItems[0].size, selItems[0].mtime, true).catch((e) => toast('error', errorText(t, e)))}>
              <ArrowSquareOut size={16} />
              {t('files.open')}
            </button>
          )}
          <span className="spacer" />
          {selItems.length === 1 && (
            <button className="icon-btn" title={t('files.rename')} onClick={() => setDialog({ kind: 'rename', item: selItems[0] })}>
              <PencilSimple size={17} />
            </button>
          )}
          <button className="icon-btn" title={t('files.delete')} onClick={() => setDialog({ kind: 'delete', items: selItems })}>
            <Trash size={17} color="var(--bad)" />
          </button>
        </div>
      )}

      {dragOver === `files:${serial}` && (
        <div className="drop-veil">
          <div>
            <UploadSimple size={30} />
            {t('files.dropHere', { folder: folderName })}
          </div>
        </div>
      )}

      {dialog?.kind === 'mkdir' && (
        <Prompt title={t('files.newFolder')} label={t('files.folderName')} initial="" confirm={t('common.create')} onSubmit={doMkdir} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'rename' && (
        <Prompt
          title={t('files.rename')}
          label={t('files.newName')}
          initial={dialog.item.name}
          confirm={t('common.save')}
          onSubmit={(name) => void doRename(dialog.item, name)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <Confirm
          title={dialog.items.length === 1 ? t('files.deleteOne', { name: dialog.items[0].name }) : t('files.deleteMany', { n: dialog.items.length })}
          confirm={t('common.delete')}
          danger
          onConfirm={() => void doDelete(dialog.items)}
          onClose={() => setDialog(null)}
        />
      )}
      {viewer && <Viewer serial={serial} items={viewer.items} start={viewer.index} onClose={() => setViewer(null)} onDeleted={() => void load(path, true)} />}
    </div>
  );
}

