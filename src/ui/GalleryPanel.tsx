import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowClockwise, Check, CheckSquare, Download, FilmStrip, Image as ImageIcon, Images, Play } from '@phosphor-icons/react';
import { api, thumbUrl, type Device, type MediaItem } from '../lib/api';
import { bytes, monthLabel, previewable } from '../lib/format';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { beginDragOut, type DragSource } from '../lib/dragout';
import { Empty } from './kit';
import { Viewer } from './Viewer';

const PAGE = 240;

function Tile({
  serial,
  item,
  selected,
  selecting,
  onOpen,
  onToggle,
  dragSource,
}: {
  serial: string;
  item: MediaItem;
  selected: boolean;
  selecting: boolean;
  onOpen: () => void;
  onToggle: () => void;
  dragSource: () => DragSource;
}) {
  const [state, setState] = useState<'loading' | 'ok' | 'none'>(item.kind === 'video' || !previewable(item.name) ? 'none' : 'loading');
  const lang = useStore((s) => s.lang);
  return (
    <button
      className={`tile${selected ? ' sel' : ''}`}
      onPointerDown={(e) => beginDragOut(e, serial, dragSource)}
      onClick={selecting ? onToggle : onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        onToggle();
      }}
      title={`${item.name} · ${bytes(item.size, lang)}`}
    >
      {state !== 'none' && (
        <img
          src={thumbUrl(serial, item)}
          draggable={false}
          loading="lazy"
          decoding="async"
          alt=""
          className={state === 'ok' ? 'loaded' : ''}
          onLoad={() => setState('ok')}
          onError={() => setState('none')}
        />
      )}
      {state === 'none' && (
        <div className="tile-fallback">
          {item.kind === 'video' ? <FilmStrip size={26} /> : <ImageIcon size={26} />}
          <span>{item.name}</span>
        </div>
      )}
      {item.kind === 'video' && (
        <span className="tile-badge">
          <Play size={10} weight="fill" />
          {bytes(item.size, lang)}
        </span>
      )}
      {(selecting || selected) && (
        <span className="tile-check">
          <Check size={13} weight="bold" />
        </span>
      )}
    </button>
  );
}

export function GalleryPanel({ device }: { device: Device }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const serial = device.serial;
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<'all' | 'image' | 'video'>('all');
  const [album, setAlbum] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewer, setViewer] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await api.gallery(serial));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setLoading(false);
    }
  }, [serial, t]);

  useEffect(() => {
    if (device.state === 'device' && items === null && !loading) void load();
  }, [device.state, items, loading, load]);

  const albums = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of items ?? []) counts.set(i.album, (counts.get(i.album) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  const filtered = useMemo(
    () => (items ?? []).filter((i) => (kind === 'all' || i.kind === kind) && (!album || i.album === album)),
    [items, kind, album],
  );

  const shown = filtered.slice(0, limit);
  const groups = useMemo(() => {
    const out: { label: string; items: { item: MediaItem; index: number }[] }[] = [];
    shown.forEach((item, index) => {
      const label = monthLabel(item.mtime, lang);
      if (!out.length || out[out.length - 1].label !== label) out.push({ label, items: [] });
      out[out.length - 1].items.push({ item, index });
    });
    return out;
  }, [shown, lang]);

  useEffect(() => setLimit(PAGE), [kind, album]);

  const toggle = (p: string) => {
    const next = new Set(selected);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    setSelected(next);
    if (!selecting) setSelecting(true);
  };

  const open = (index: number) => {
    const item = filtered[index];
    if (!previewable(item.name)) {
      void api.openRemote(serial, item.path, item.size, item.mtime, true).catch((e) => toast('error', errorText(t, e)));
      return;
    }
    setViewer(index);
  };

  const download = async () => {
    try {
      await api.pull(serial, [...selected]);
      setSelected(new Set());
      setSelecting(false);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  return (
    <div className="gallery">
      <div className="gallery-bar">
        {(['all', 'image', 'video'] as const).map((k) => (
          <button key={k} className={`chip${kind === k ? ' active' : ''}`} onClick={() => setKind(k)}>
            {k === 'all' ? t('gallery.all') : k === 'image' ? t('gallery.photos') : t('gallery.videos')}
          </button>
        ))}
        <select className="select" style={{ width: 'auto', height: 30, borderRadius: 99, fontSize: 13 }} value={album} onChange={(e) => setAlbum(e.target.value)}>
          <option value="">{t('gallery.allAlbums')}</option>
          {albums.map(([name, n]) => (
            <option key={name} value={name}>
              {name} ({n})
            </option>
          ))}
        </select>
        <span className="faint gallery-count" style={{ fontSize: 12.5, marginLeft: 4 }}>
          {items && t('gallery.count', { n: filtered.length.toLocaleString(lang) })}
        </span>
        <span className="spacer" />
        {selecting ? (
          <>
            <button className="btn sm ghost" onClick={() => setSelected(new Set(shown.map((i) => i.path)))}>
              <CheckSquare size={16} />
              {t('gallery.selectAll')}
            </button>
            <button className="btn sm ghost" onClick={() => { setSelecting(false); setSelected(new Set()); }}>
              {t('gallery.done')}
            </button>
          </>
        ) : (
          <>
            <button className="icon-btn" title={t('files.refresh')} onClick={() => void load()} disabled={loading}>
              <ArrowClockwise size={17} />
            </button>
            <button className="btn sm" onClick={() => setSelecting(true)} disabled={!filtered.length}>
              <CheckSquare size={16} />
              {t('gallery.select')}
            </button>
          </>
        )}
      </div>

      <div
        className="gallery-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 600 && limit < filtered.length) setLimit(limit + PAGE);
        }}
      >
        {loading && !items && <Empty icon={<div className="spinner lg" />} title={t('gallery.loading')} />}
        {error && <Empty icon={<Images size={26} />} title={t('err.generic')}>{error}</Empty>}
        {items && !filtered.length && !loading && <Empty icon={<Images size={26} />} title={t('gallery.empty')} />}
        {groups.map((g) => (
          <section key={g.label}>
            <div className="month">{g.label}</div>
            <div className="grid">
              {g.items.map(({ item, index }) => (
                <Tile
                  key={item.path}
                  serial={serial}
                  item={item}
                  selected={selected.has(item.path)}
                  selecting={selecting}
                  onOpen={() => open(index)}
                  onToggle={() => toggle(item.path)}
                  dragSource={() => {
                    const list = selected.has(item.path) ? (items ?? []).filter((i) => selected.has(i.path)) : [item];
                    return { paths: list.map((i) => i.path), size: list.reduce((n, i) => n + i.size, 0) };
                  }}
                />
              ))}
            </div>
          </section>
        ))}
        {limit < filtered.length && (
          <div style={{ textAlign: 'center', padding: 16 }}>
            <button className="btn sm" onClick={() => setLimit(limit + PAGE)}>
              {t('gallery.more')}
            </button>
          </div>
        )}
      </div>

      {selected.size > 0 && (
        <div className="selbar">
          <span className="muted" style={{ fontWeight: 560 }}>
            {t('files.selected', { n: selected.size })}
          </span>
          <span className="spacer" />
          <button className="btn sm primary" onClick={download}>
            <Download size={16} weight="bold" />
            {t('gallery.download', { n: selected.size })}
          </button>
        </div>
      )}

      {viewer !== null && (
        <Viewer
          serial={serial}
          items={filtered.filter((i) => previewable(i.name)).map((i) => ({ ...i }))}
          start={Math.max(0, filtered.filter((i) => previewable(i.name)).indexOf(filtered[viewer]))}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
