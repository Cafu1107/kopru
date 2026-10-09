import { useEffect, useState } from 'react';
import { ArrowSquareOut, CaretLeft, CaretRight, Download, X } from '@phosphor-icons/react';
import { api, bridgeUrl, fileUrl } from '../lib/api';
import { bytes, dateTime, previewable } from '../lib/format';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';

export interface ViewItem {
  path: string;
  name: string;
  size: number;
  mtime: number;
  kind: 'image' | 'video';
}

/** Full-window preview of phone photos and videos. */
export function Viewer({
  serial,
  items,
  start,
  onClose,
}: {
  serial: string;
  items: ViewItem[];
  start: number;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const [index, setIndex] = useState(start);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [video, setVideo] = useState<{ transfer: number; name: string } | null>(null);
  const item = items[index];
  const transfer = useStore((s) => (video ? s.transfers[video.transfer] : undefined));
  const canShow = item && previewable(item.name) !== null;

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    setVideo(null);
    if (!item || item.kind !== 'video' || !canShow) return;
    let cancelled = false;
    api
      .openRemote(serial, item.path, item.size, item.mtime, false)
      .then((r) => !cancelled && setVideo({ transfer: r.id, name: r.name }))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [serial, item, canShow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      else if (e.key === 'ArrowRight') setIndex((i) => Math.min(items.length - 1, i + 1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [items.length, onClose]);

  if (!item) return null;

  const save = async () => {
    try {
      await api.pull(serial, [item.path]);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };
  const openPc = async () => {
    try {
      await api.openRemote(serial, item.path, item.size, item.mtime, true);
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const videoReady = transfer?.state === 'done' && video;
  const progress = transfer && transfer.total ? transfer.done / transfer.total : 0;

  return (
    <div className="viewer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="viewer-bar">
        <div className="viewer-title">
          {item.name}
          <span style={{ marginLeft: 10, fontWeight: 400, color: '#a99d92', fontSize: 12.5 }}>
            {bytes(item.size, lang)} · {dateTime(item.mtime, lang)} · {index + 1}/{items.length}
          </span>
        </div>
        <button className="btn sm" onClick={save}>
          <Download size={16} weight="bold" />
          {t('viewer.download')}
        </button>
        <button className="btn sm ghost" style={{ color: '#d8cfc6' }} onClick={openPc}>
          <ArrowSquareOut size={16} />
          {t('viewer.openPc')}
        </button>
        <button className="icon-btn" title={t('viewer.close')} onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className="viewer-stage" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {!canShow || failed ? (
          <div className="empty" style={{ color: '#c9bfb5' }}>
            <strong style={{ color: '#fff' }}>{t('viewer.noPreview')}</strong>
            <button className="btn primary" onClick={openPc}>
              {t('viewer.openPc')}
            </button>
          </div>
        ) : item.kind === 'image' ? (
          <>
            {!loaded && <div className="spinner lg" style={{ position: 'absolute' }} />}
            <img
              key={item.path}
              src={fileUrl(serial, item.path)}
              alt={item.name}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
              style={{ opacity: loaded ? 1 : 0 }}
            />
          </>
        ) : videoReady ? (
          <video key={item.path} src={bridgeUrl(`/local/${encodeURIComponent(video.name)}`)} controls autoPlay />
        ) : (
          <div style={{ width: 280, display: 'grid', gap: 12, justifyItems: 'center', color: '#c9bfb5' }}>
            <div className="spinner lg" />
            <span>{t('viewer.loading')}</span>
            <div className="progress" style={{ width: '100%' }}>
              <div style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          </div>
        )}
        {index > 0 && (
          <button className="viewer-nav prev" title={t('viewer.prev')} onClick={() => setIndex(index - 1)}>
            <CaretLeft size={22} weight="bold" />
          </button>
        )}
        {index < items.length - 1 && (
          <button className="viewer-nav next" title={t('viewer.next')} onClick={() => setIndex(index + 1)}>
            <CaretRight size={22} weight="bold" />
          </button>
        )}
      </div>
    </div>
  );
}
