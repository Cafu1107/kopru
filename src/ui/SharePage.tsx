import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CheckCircle,
  Copy,
  DeviceMobile,
  DownloadSimple,
  FolderOpen,
  Info,
  PaperPlaneTilt,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { api, type Offer, type ShareInfo } from '../lib/api';
import { bytes, dateTime, fileKind } from '../lib/format';
import { useDropTarget } from '../lib/drop';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Qr } from './kit';
import { KindIcon } from './FilesPanel';
import { copyText } from './TextPanel';

export function SharePage() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const phones = useStore((s) => s.sharePhones);
  const received = useStore((s) => s.received);
  const texts = useStore((s) => s.texts);
  const setTexts = useStore((s) => s.setTexts);
  const addText = useStore((s) => s.addText);
  const dragOver = useStore((s) => s.dragOver);
  const info = useStore((s) => s.info);
  const [share, setShare] = useState<ShareInfo | null>(null);
  const [urlIndex, setUrlIndex] = useState(0);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [msg, setMsg] = useState('');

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

  const offer = async (paths: string[]) => {
    if (paths.length) setOffers(await api.shareOffer(paths));
  };
  useDropTarget('share', (p) => void offer(p));

  const code = share?.pairUrl?.split('#')[1] ?? '';
  const url = share?.urls[urlIndex] ? `${share.urls[urlIndex]}#${code}` : '';
  const items = Object.values(received).reverse();

  const sendMsg = async () => {
    if (!msg.trim()) return;
    try {
      addText(await api.shareSendText(msg));
      setMsg('');
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const phoneName = (id: string) => (id === 'pc' ? t('share.fromPc') : (phones.find((p) => p.id === id)?.name ?? id));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('share.title')}</h1>
          <p>{t('share.lead')}</p>
        </div>
      </div>

      <div className="share-grid">
        <div className="share-col">
          <section className="card card-pad" style={{ display: 'grid', gap: 16, justifyItems: 'center' }}>
            <h2 style={{ justifySelf: 'start' }}>{t('share.scan')}</h2>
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
              <div className="qr" />
            )}
            <ol className="steps" style={{ justifySelf: 'stretch' }}>
              <li>{t('share.step1')}</li>
              <li>{t('share.step2')}</li>
              <li>{t('share.step3')}</li>
            </ol>
            {share && share.urls.length > 0 && (
              <div style={{ justifySelf: 'stretch', display: 'grid', gap: 8 }}>
                <span className="faint" style={{ fontSize: 12.5 }}>
                  {t('share.orOpen')}
                </span>
                <div className="url-box">
                  <span>{share.urls[urlIndex].replace(/\/$/, '')}</span>
                  <span className="pair-code" title={t('share.codeHint')}>
                    {share.code}
                  </span>
                  <button className="icon-btn" style={{ width: 28, height: 28 }} title={t('share.copyLink')} onClick={async () => (await copyText(url)) && toast('ok', t('common.copied'))}>
                    <Copy size={15} />
                  </button>
                </div>
                <div className="row">
                  {share.urls.length > 1 && (
                    <select className="select" style={{ height: 30, fontSize: 13 }} value={urlIndex} onChange={(e) => setUrlIndex(Number(e.target.value))}>
                      {share.urls.map((u, i) => (
                        <option key={u} value={i}>
                          {u.replace(/^http:\/\//, '').replace(/\/$/, '')}
                        </option>
                      ))}
                    </select>
                  )}
                  <span className="spacer" />
                  <button className="btn sm ghost" title={t('share.newCodeHint')} onClick={async () => setShare(await api.shareNewCode())}>
                    <ArrowsClockwise size={15} />
                    {t('share.newCode')}
                  </button>
                </div>
              </div>
            )}
            <div className="notice" style={{ justifySelf: 'stretch' }}>
              <Info size={16} />
              <span>{t('share.firewall')}</span>
            </div>
          </section>

          <section className="card card-pad" style={{ display: 'grid', gap: 10 }}>
            <h2>{t('share.phones')}</h2>
            {phones.length === 0 && <span className="faint" style={{ fontSize: 13 }}>{t('share.noPhones')}</span>}
            <div className="list">
              {phones.map((p) => (
                <div key={p.id} className={`list-row${p.approved ? '' : ' pending'}`}>
                  <div className="nav-icon">
                    <DeviceMobile size={18} />
                  </div>
                  <div className="list-main">
                    <div className="list-title">{p.name}</div>
                    <div className="list-sub">
                      <span className={`dot${p.approved && p.online ? ' ok' : !p.approved ? ' warn' : ''}`} />
                      {!p.approved ? t('share.pending') : p.online ? t('share.online') : t('share.offlineState')}
                      <span className="mono">{p.ip}</span>
                    </div>
                  </div>
                  {p.approved ? (
                    <button className="btn sm ghost" onClick={() => void api.shareForget(p.id)}>
                      {t('share.remove')}
                    </button>
                  ) : (
                    <>
                      <button className="btn sm ghost" onClick={() => void api.shareDecide(p.id, false)}>
                        {t('share.deny')}
                      </button>
                      <button className="btn sm primary" onClick={() => void api.shareDecide(p.id, true)}>
                        {t('share.allow')}
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="share-col">
          <section className="card card-pad" style={{ display: 'grid', gap: 12 }}>
            <div className="row">
              <h2 style={{ flex: 1 }}>{t('share.received')}</h2>
              {info && (
                <button className="btn sm ghost" onClick={() => void api.openPath(useStore.getState().info?.saveDir ?? info.saveDir).catch(() => {})}>
                  <FolderOpen size={16} />
                  {t('share.openFolder')}
                </button>
              )}
            </div>
            {items.length === 0 && <span className="faint" style={{ fontSize: 13 }}>{t('share.receivedEmpty')}</span>}
            <div className="list">
              {items.map((r) => (
                <div key={r.id} className="list-row">
                  <KindIcon kind={fileKind(r.name)} />
                  <div className="list-main">
                    <div className="list-title">{r.name}</div>
                    <div className="list-sub">
                      {r.state === 'done' && <CheckCircle size={13} color="var(--ok)" weight="fill" />}
                      {r.state === 'error' && <WarningCircle size={13} color="var(--bad)" weight="fill" />}
                      {r.phoneName} · {r.state === 'running' && r.size ? `${bytes(r.done, lang)} / ${bytes(r.size, lang)}` : bytes(r.size || r.done, lang)}
                    </div>
                    {r.state === 'running' && (
                      <div className={`progress${r.size ? '' : ' indeterminate'}`} style={{ marginTop: 6 }}>
                        <div style={{ width: `${r.size ? Math.round((r.done / r.size) * 100) : 30}%` }} />
                      </div>
                    )}
                  </div>
                  {r.state === 'done' && (
                    <>
                      <button className="icon-btn" title={t('tr.openFile')} onClick={() => void api.openPath(r.path)}>
                        <ArrowSquareOut size={17} />
                      </button>
                      <button className="icon-btn" title={t('tr.show')} onClick={() => void api.reveal(r.path)}>
                        <FolderOpen size={17} />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="card card-pad" style={{ display: 'grid', gap: 12 }} data-drop="share">
            <h2>{t('share.send')}</h2>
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
          </section>

          <section className="card card-pad" style={{ display: 'grid', gap: 12 }}>
            <div className="row">
              <h2 style={{ flex: 1 }}>{t('share.messages')}</h2>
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
            {texts.length === 0 && <span className="faint" style={{ fontSize: 13 }}>{t('share.msgEmpty')}</span>}
            {texts.map((m) => (
              <div key={m.id} className={`msg${m.from === 'pc' ? ' pc' : ''}`}>
                <div className="msg-head">
                  <strong style={{ color: 'var(--text-2)' }}>{phoneName(m.from)}</strong>
                  <span>{dateTime(m.at / 1000, lang)}</span>
                  <span className="spacer" />
                  <button className="icon-btn" style={{ width: 26, height: 26 }} title={t('common.copy')} onClick={async () => (await copyText(m.text)) && toast('ok', t('common.copied'))}>
                    <Copy size={14} />
                  </button>
                </div>
                <div className="clip-text">{m.text}</div>
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}
