import { ArrowDown, ArrowSquareOut, ArrowUp, CheckCircle, FolderOpen, Info, WarningCircle, X, XCircle } from '@phosphor-icons/react';
import { api, type Transfer } from '../lib/api';
import { bytes } from '../lib/format';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Modal } from './kit';

function TransferCard({ tr }: { tr: Transfer }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const dismiss = useStore((s) => s.dismissTransfer);
  const running = tr.state === 'running';
  const pct = tr.total ? Math.min(100, (tr.done / tr.total) * 100) : 0;
  const title =
    tr.state === 'done'
      ? tr.kind === 'install'
        ? t('tr.installed')
        : t('tr.done')
      : tr.state === 'cancelled'
        ? t('tr.cancelled')
        : tr.state === 'error'
          ? t('tr.error')
          : t(tr.kind === 'drag' ? 'tr.open' : `tr.${tr.kind}`);
  const label = /^\d+ items$/.test(tr.label) ? t('tr.items', { n: tr.label.split(' ')[0] }) : tr.label;
  return (
    <div className="tcard">
      <div className="tcard-head">
        <div className={`tcard-icon${tr.state === 'done' ? ' ok' : tr.state === 'error' ? ' bad' : ''}`}>
          {tr.state === 'done' ? (
            <CheckCircle size={17} weight="fill" />
          ) : tr.state === 'error' ? (
            <WarningCircle size={17} weight="fill" />
          ) : tr.kind === 'push' || tr.kind === 'install' ? (
            <ArrowUp size={16} weight="bold" />
          ) : (
            <ArrowDown size={16} weight="bold" />
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="tcard-title">
            {title} · {label}
          </div>
          <div className="tcard-sub">
            {tr.state === 'error'
              ? errorText(t, tr.error)
              : running && tr.total
                ? `${bytes(tr.done, lang)} / ${bytes(tr.total, lang)}${tr.files > 1 ? ` · ${t('tr.files', { done: tr.filesDone, total: tr.files })}` : ''}`
                : running
                  ? tr.current
                  : tr.total
                    ? bytes(tr.total, lang)
                    : ''}
          </div>
        </div>
        {running ? (
          <button className="icon-btn" title={t('tr.cancel')} onClick={() => void api.cancelTransfer(tr.id)}>
            <XCircle size={18} />
          </button>
        ) : (
          <button className="icon-btn" title={t('tr.dismiss')} onClick={() => dismiss(tr.id)}>
            <X size={16} />
          </button>
        )}
      </div>
      {running && (
        <div className={`progress${tr.total ? '' : ' indeterminate'}`}>
          <div style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
      )}
      {tr.state === 'done' && tr.kind === 'pull' && tr.outputs.length > 0 && (
        <div className="tcard-actions">
          {tr.outputs.length === 1 && (
            <button className="btn sm" onClick={() => void api.openPath(tr.outputs[0])}>
              <ArrowSquareOut size={15} />
              {t('tr.openFile')}
            </button>
          )}
          <button className="btn sm ghost" onClick={() => void api.reveal(tr.outputs[0])} title={tr.dest}>
            <FolderOpen size={15} />
            {t('tr.show')}
          </button>
        </div>
      )}
    </div>
  );
}

export function TransferDock() {
  const transfers = useStore((s) => s.transfers);
  // Temporary copies for previews are not worth a card unless they fail.
  const list = Object.values(transfers)
    .filter((tr) => (tr.kind !== 'open' && tr.kind !== 'drag') || tr.state === 'error')
    .sort((a, b) => b.id - a.id)
    .slice(0, 4);
  if (!list.length) return null;
  return (
    <div className="dock">
      {list.map((tr) => (
        <TransferCard key={tr.id} tr={tr} />
      ))}
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const drop = useStore((s) => s.dropToast);
  return (
    <div className="toasts">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.kind}`} onClick={() => !x.action && drop(x.id)}>
          {x.kind === 'ok' ? <CheckCircle size={18} weight="fill" /> : x.kind === 'error' ? <WarningCircle size={18} weight="fill" /> : <Info size={18} weight="fill" />}
          <div className="toast-text">
            {x.text}
            {x.action && (
              <div>
                <button
                  className="link"
                  onClick={() => {
                    x.action!.run();
                    drop(x.id);
                  }}
                >
                  {x.action.label}
                </button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Asks the PC user about a phone that scanned the Wi-Fi sharing QR. */
export function ShareRequest() {
  const t = useT();
  const requests = useStore((s) => s.shareRequests);
  const dropRequest = useStore((s) => s.dropShareRequest);
  const req = requests[0];
  if (!req) return null;
  const decide = (allow: boolean) => {
    dropRequest(req.id);
    void api.shareDecide(req.id, allow);
  };
  return (
    <Modal onClose={() => decide(false)}>
      <h3>{t('share.request', { name: req.name })}</h3>
      <p>{t('share.requestBody', { ip: req.ip })}</p>
      <div className="modal-actions">
        <button className="btn ghost" onClick={() => decide(false)}>
          {t('share.deny')}
        </button>
        <button className="btn primary" autoFocus onClick={() => decide(true)}>
          {t('share.allow')}
        </button>
      </div>
    </Modal>
  );
}

