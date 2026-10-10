import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowsClockwise,
  Copy,
  DeviceMobile,
  DownloadSimple,
  FolderOpen,
  Globe,
  Info,
  PaperPlaneTilt,
  QrCode,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { api, receivedUrl, type Offer, type Received, type ShareInfo } from '../lib/api';
import { bytes, dateTime, fileKind } from '../lib/format';
import { useDropTarget } from '../lib/drop';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Qr } from './kit';
import { DeviceObject } from './Phone';
import { KindIcon } from './FilesPanel';
import { copyText } from './TextPanel';

function ReceivedTile({ r }: { r: Received }) {
  const lang = useStore((s) => s.lang);
  const t = useT();
  const [broken, setBroken] = useState(false);
  const image = fileKind(r.name) === 'image' && r.state === 'done' && !broken;
  return (
    <button
      className={`recv${image ? '' : ' file'}`}
      title={r.name}
      onClick={() => r.state === 'done' && void api.openPath(r.path)}
      onContextMenu={(e) => {
        e.preventDefault();
        if (r.state === 'done') void api.reveal(r.path);
      }}
    >
      {image ? (
        <img src={receivedUrl(r.path)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <div className="recv-file">
          {r.state === 'error' ? <WarningCircle size={28} color="var(--bad)" /> : <KindIcon kind={fileKind(r.name)} size={20} />}
        </div>
      )}
      {r.state === 'running' ? (
        <div className={`progress${r.size ? '' : ' indeterminate'}`}>
          <div style={{ transform: `scaleX(${r.size ? r.done / r.size : 0.3})` }} />
        </div>
      ) : (
        <div className="recv-cap">
          <b>{r.name}</b>
          <span>
            {r.phoneName} · {bytes(r.size || r.done, lang)}
            {r.state === 'error' && ` · ${t('tr.error')}`}
          </span>
        </div>
      )}
    </button>
  );
}

export function SharePage() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const phones = useStore((s) => s.sharePhones);
  const received = useStore((s) => s.received);
  const seenAt = useStore((s) => s.seenAt);
  const texts = useStore((s) => s.texts);
  const setTexts = useStore((s) => s.setTexts);
  const addText = useStore((s) => s.addText);
  const dragOver = useStore((s) => s.dragOver);
  const info = useStore((s) => s.info);
  const [share, setShare] = useState<ShareInfo | null>(null);
  const [urlIndex, setUrlIndex] = useState(0);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [msg, setMsg] = useState('');
  const [showQr, setShowQr] = useState(false);
  const bubblesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const un = listen<Offer[]>('share-offers', (e) => setOffers(e.payload));
    return () => void un.then((f) => f());
  }, []);

  useEffect(() => {
    void api.shareInfo().then(setShare);
    void api.shareOffers().then(setOffers);
    void api.sharePhones().then((p) => useStore.getState().setSharePhones(p));
    void api.shareTexts().then(setTexts);
  }, [setTexts]);

  useEffect(() => {
    bubblesRef.current?.scrollTo({ top: bubblesRef.current.scrollHeight });
  }, [texts.length]);

  const offer = async (paths: string[]) => {
    if (paths.length) setOffers(await api.shareOffer(paths));
  };
  useDropTarget('share', (p) => void offer(p));

  const code = share?.code ?? '';
  const base = share?.urls[urlIndex] ?? '';
  const url = base ? `${base}#k=${code}` : '';
  const items = Object.values(received).sort((a, b) => (seenAt[`r${b.id}`] ?? 0) - (seenAt[`r${a.id}`] ?? 0));
  const ordered = [...texts].reverse();

  const sendMsg = async () => {
    if (!msg.trim()) return;
    try {
      addText(await api.shareSendText(msg));
      setMsg('');
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const approved = phones.filter((p) => p.approved);
  const pending = phones.filter((p) => !p.approved);
  // The stage shows the connected phones; with none yet, the QR code is the subject.
  const qrOnStage = approved.length === 0 || showQr;

  const phoneName = (id: string) => (id === 'pc' ? (info?.pcName ?? t('share.fromPc')) : (phones.find((p) => p.id === id)?.name ?? id));

  const qrPlate = (
    <div className="qr-stage">
      <div className="pedestal">
        {share?.error ? (
          <div className="notice bad">
            <WarningCircle size={17} />
            {t('share.notRunning', { error: share.error })}
          </div>
        ) : url ? (
          <Qr text={url} />
        ) : share ? (
          <div className="notice warn">
            <WarningCircle size={17} />
            {t('share.noNetwork')}
          </div>
        ) : (
          <div className="qr skeleton" />
        )}
      </div>
      {url && (
        <div className="qr-code">
          <span className="code-big" title={t('share.codeHint')}>
            {code}
          </span>
          <span className="url-line">{base.replace(/^http:\/\//, '').replace(/\/$/, '')}</span>
        </div>
      )}
      <ol className="mini-steps">
        <li>{t('share.step1')}</li>
        <li>{t('share.step2')}</li>
        <li>{t('share.step3')}</li>
      </ol>
      <div className="row qr-actions">
        {share && share.urls.length > 1 && (
          <select className="select" style={{ height: 32, fontSize: 12.5, width: 'auto' }} value={urlIndex} onChange={(e) => setUrlIndex(Number(e.target.value))}>
            {share.urls.map((u, i) => (
              <option key={u} value={i}>
                {u.replace(/^http:\/\//, '').replace(/\/$/, '')}
              </option>
            ))}
          </select>
        )}
        <button className="btn sm ghost" disabled={!url} onClick={async () => (await copyText(url)) && toast('ok', t('common.copied'))}>
          <Copy size={15} />
          {t('share.copyLink')}
        </button>
        <button className="btn sm ghost" title={t('share.newCodeHint')} onClick={async () => setShare(await api.shareNewCode())}>
          <ArrowsClockwise size={15} />
          {t('share.newCode')}
        </button>
        {approved.length > 0 && (
          <button className="btn sm" onClick={() => setShowQr(false)}>
            {t('share.backToPhones')}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="share" data-drop="share">
      <div className="page-head">
        <div>
          <h1>{t('share.title')}</h1>
          <p>{t('share.lead')}</p>
        </div>
      </div>

      <section className="share-stage">
        {pending.length > 0 && (
          <div className="list share-pending">
            {pending.map((p) => (
              <div key={p.id} className="list-row pending">
                <DeviceMobile size={20} />
                <div className="list-main">
                  <div className="list-title">{p.name}</div>
                  <div className="list-sub">{t('share.pending')}</div>
                </div>
                <button className="btn sm ghost" onClick={() => void api.shareDecide(p.id, false)}>
                  {t('share.deny')}
                </button>
                <button className="btn sm primary" onClick={() => void api.shareDecide(p.id, true)}>
                  {t('share.allow')}
                </button>
              </div>
            ))}
          </div>
        )}

        {qrOnStage ? (
          qrPlate
        ) : (
          <div className="share-phones">
            <div className="share-phones-row">
              {approved.map((p) => (
                <div key={p.id} className={`share-phone${p.online ? '' : ' idle'}`}>
                  <div className="pedestal">
                    <DeviceObject width={p.online ? 118 : 92} title={p.name}>
                      <div className="screen-state">
                        <Globe size={28} weight="duotone" />
                      </div>
                    </DeviceObject>
                  </div>
                  <strong>{p.name}</strong>
                  <span className="list-sub">
                    <span className={`dot${p.online ? ' ok' : ''}`} />
                    {p.online ? t('share.online') : t('share.offlineState')}
                  </span>
                  <button className="btn sm" title={t('share.remove')} onClick={() => void api.shareForget(p.id)}>
                    <X size={14} />
                    {t('share.remove')}
                  </button>
                </div>
              ))}
            </div>
            <button className="btn sm" onClick={() => setShowQr(true)}>
              <QrCode size={16} />
              {t('share.addPhone')}
            </button>
          </div>
        )}

        <div className="notice">
          <Info size={16} />
          <span>{t('share.firewall')}</span>
        </div>
      </section>

      <div className="share-col glass">
        <section className="share-sec">
          <div className="box-head">
            <h2>{t('share.received')}</h2>
            {info && (
              <button className="btn sm ghost" onClick={() => void api.openPath(info.saveDir).catch(() => {})}>
                <FolderOpen size={16} />
                {t('share.openFolder')}
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <span className="faint" style={{ fontSize: 13 }}>{t('share.receivedEmpty')}</span>
          ) : (
            <div className="recv-grid">
              {items.map((r) => (
                <ReceivedTile key={r.id} r={r} />
              ))}
            </div>
          )}
        </section>

        <section className="share-sec">
          <div className="box-head">
            <h2>{t('share.send')}</h2>
          </div>
          <div className={`dropzone${dragOver === 'share' ? ' over' : ''}`}>
            <UploadSimple size={26} color="var(--accent)" />
            <span>{t('share.sendHint')}</span>
            <button
              className="btn sm"
              onClick={async () => {
                const p = await openDialog({ multiple: true });
                if (p) await offer(Array.isArray(p) ? p : [p]);
              }}
            >
              {t('share.choose')}
            </button>
          </div>
          {offers.length > 0 && (
            <div className="list">
              {offers.map((o) => (
                <div key={o.id} className="list-row">
                  <KindIcon kind={fileKind(o.name)} />
                  <div className="list-main">
                    <div className="list-title">{o.name}</div>
                    <div className="list-sub">
                      <DownloadSimple size={12} />
                      {bytes(o.size, lang)}
                    </div>
                  </div>
                  <button className="icon-btn" title={t('share.unoffer')} onClick={async () => setOffers(await api.shareUnoffer(o.id))}>
                    <X size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="share-sec">
          <div className="box-head">
            <h2>{t('share.messages')}</h2>
            {texts.length > 0 && (
              <button
                className="btn sm ghost"
                onClick={async () => {
                  await api.shareClearTexts();
                  setTexts([]);
                }}
              >
                <Trash size={15} />
                {t('share.clear')}
              </button>
            )}
          </div>
          {texts.length === 0 ? (
            <span className="faint" style={{ fontSize: 13 }}>{t('share.msgEmpty')}</span>
          ) : (
            <div className="bubbles" ref={bubblesRef}>
              {ordered.map((m) => (
                <div key={m.id} className={`bubble${m.from === 'pc' ? ' pc' : ''}`}>
                  <div className="bubble-head">
                    <strong>{phoneName(m.from)}</strong>
                    <span>{dateTime(m.at / 1000, lang)}</span>
                    <span className="spacer" />
                    <button
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      title={t('common.copy')}
                      onClick={async () => (await copyText(m.text)) && toast('ok', t('common.copied'))}
                    >
                      <Copy size={13} />
                    </button>
                  </div>
                  <div className="clip-text">{m.text}</div>
                </div>
              ))}
            </div>
          )}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMsg();
            }}
          >
            <input className="input" placeholder={t('share.msgPlaceholder')} value={msg} onChange={(e) => setMsg(e.target.value)} />
            <button className="btn primary" type="submit" disabled={!msg.trim()}>
              <PaperPlaneTilt size={16} weight="bold" />
              {t('share.sendMsg')}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
