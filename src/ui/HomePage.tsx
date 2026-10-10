import { useEffect, useMemo, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowDown,
  ArrowSquareOut,
  ArrowUp,
  BatteryCharging,
  CheckCircle,
  Desktop,
  DeviceMobile,
  DeviceMobileCamera,
  Folders,
  FolderOpen,
  Globe,
  Images,
  LockKey,
  PaperPlaneTilt,
  ShareNetwork,
  TextAa,
  Usb,
  WarningCircle,
  WifiHigh,
  X,
  XCircle,
} from '@phosphor-icons/react';
import { api, screenUrl, type Device, type SharePhone } from '../lib/api';
import { bytes, dateTime } from '../lib/format';
import { useDropTarget } from '../lib/drop';
import { errorText } from '../i18n';
import { deviceName, tNow, useStore, useT } from '../store';
import { useInterval } from './kit';
import { DeviceObject } from './Phone';

async function sendToPhone(serial: string, paths: string[]) {
  const apks = paths.filter((p) => p.toLowerCase().endsWith('.apk'));
  const rest = paths.filter((p) => !p.toLowerCase().endsWith('.apk'));
  for (const apk of apks) await api.installApk(serial, apk);
  if (rest.length) await api.push(serial, rest, '/sdcard/Download');
}

function LiveScreen({ device }: { device: Device }) {
  const t = useT();
  const [tick, setTick] = useState(() => Date.now());
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  useInterval(() => setTick(Date.now()), device.state === 'device' ? 10_000 : null);
  if (device.state !== 'device') {
    return (
      <div className="screen-state">
        <LockKey size={30} weight="duotone" />
        <span>{t('home.waitAllow')}</span>
      </div>
    );
  }
  return (
    <>
      {state !== 'ok' && (
        <div className="screen-state">
          {state === 'loading' ? <div className="spinner" /> : <DeviceMobileCamera size={30} weight="duotone" />}
        </div>
      )}
      <img
        src={screenUrl(device.serial, tick)}
        alt=""
        draggable={false}
        style={{ opacity: state === 'ok' ? 1 : 0 }}
        onLoad={() => setState('ok')}
        onError={() => setState((s) => (s === 'ok' ? 'ok' : 'error'))}
      />
    </>
  );
}

/** A phone that cannot be used right now stands a size smaller. */
const idleSize = (size: number) => Math.round(size * 0.74);

function PhoneCard({ device, size }: { device: Device; size: number }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const go = useStore((s) => s.go);
  const toast = useStore((s) => s.toast);
  const dragOver = useStore((s) => s.dragOver);
  const ready = device.state === 'device';
  const dropId = `phone:${device.serial}`;

  const send = async (paths: string[]) => {
    if (!paths.length) return;
    try {
      await sendToPhone(device.serial, paths);
    } catch (e) {
      toast('error', errorText(tNow(), e));
    }
  };
  useDropTarget(dropId, (p) => void send(p), ready);

  const open = (tab?: 'files' | 'gallery', start?: boolean) => go({ kind: 'device', serial: device.serial, tab, start });
  const battery = device.battery;
  const free = device.storageFree;

  return (
    <div className={`phone-card${ready ? '' : ' small'}${dragOver === dropId ? ' drop' : ''}`} data-drop={ready ? dropId : undefined}>
      <div className="pedestal">
        <DeviceObject width={ready ? size : idleSize(size)} onClick={() => open()} title={deviceName(device)}>
          <LiveScreen device={device} />
        </DeviceObject>
      </div>
      <div style={{ textAlign: 'center', minWidth: 0, width: '100%' }}>
        <div className="pc-name">{deviceName(device)}</div>
        <div className="pc-meta">
          <span className="tag">
            {device.connection === 'wifi' ? <WifiHigh size={13} /> : <Usb size={13} />}
            {t(`dev.${device.connection}`)}
          </span>
          {device.android && <span className="tag">{t('device.android', { v: device.android })}</span>}
          {!ready && <span className="tag warn">{device.state === 'unauthorized' ? t('dev.unauthorized') : t('dev.offline')}</span>}
        </div>
      </div>
      {ready && battery != null && free != null && (
        <div className="pc-stats">
          <div className="stat">
            <b>
              {battery}
              <small>%</small>
            </b>
            <span>
              {device.charging && <BatteryCharging size={13} color="var(--ok)" />}
              {device.charging ? t('home.charging') : t('home.battery')}
            </span>
            <div className={`meter${battery <= 15 ? ' low' : ''}`}>
              <i style={{ width: `${battery}%` }} />
            </div>
          </div>
          <div className="stat">
            <b>
              {bytes(free, lang).split(' ')[0]}
              <small>{bytes(free, lang).split(' ')[1]}</small>
            </b>
            <span>{t('home.free')}</span>
            <div className="meter">
              <i
                style={{
                  width: `${device.storageTotal ? Math.round(((device.storageTotal - free) / device.storageTotal) * 100) : 0}%`,
                  background: 'var(--accent)',
                }}
              />
            </div>
          </div>
        </div>
      )}
      <div className="pc-actions">
        <button className="action" disabled={!ready} onClick={() => open(undefined, true)}>
          <DeviceMobile size={20} weight="duotone" />
          {t('home.screen')}
        </button>
        <button className="action" disabled={!ready} onClick={() => open('files')}>
          <Folders size={20} weight="duotone" />
          {t('home.files')}
        </button>
        <button className="action" disabled={!ready} onClick={() => open('gallery')}>
          <Images size={20} weight="duotone" />
          {t('home.gallery')}
        </button>
        <button
          className="action"
          disabled={!ready}
          onClick={async () => {
            const p = await openDialog({ multiple: true });
            if (p) await send(Array.isArray(p) ? p : [p]);
          }}
        >
          <PaperPlaneTilt size={20} weight="duotone" />
          {t('home.send')}
        </button>
      </div>
    </div>
  );
}

function BrowserPhoneCard({ phone, size }: { phone: SharePhone; size: number }) {
  const t = useT();
  const go = useStore((s) => s.go);
  const toast = useStore((s) => s.toast);
  const dragOver = useStore((s) => s.dragOver);
  const dropId = `browser:${phone.id}`;
  const offer = async (paths: string[]) => {
    if (!paths.length) return;
    try {
      await api.shareOffer(paths);
      toast('ok', t('home.sending'));
    } catch (e) {
      toast('error', errorText(tNow(), e));
    }
  };
  useDropTarget(dropId, (p) => void offer(p));
  return (
    <div className={`phone-card${phone.online ? '' : ' small'}${dragOver === dropId ? ' drop' : ''}`} data-drop={dropId}>
      <div className="pedestal">
        <DeviceObject width={phone.online ? size : idleSize(size)} onClick={() => go({ kind: 'share' })} title={phone.name}>
          <div className="screen-state">
            <Globe size={34} weight="duotone" />
            <span>{phone.online ? t('home.browser') : t('home.browserOff')}</span>
          </div>
        </DeviceObject>
      </div>
      <div style={{ textAlign: 'center', minWidth: 0, width: '100%' }}>
        <div className="pc-name">{phone.name}</div>
        <div className="pc-meta">
          <span className="tag">
            <WifiHigh size={13} />
            {t('dev.wifi')}
          </span>
          <span className={`tag${phone.online ? ' ok' : ''}`}>{phone.online ? t('share.online') : t('share.offlineState')}</span>
        </div>
      </div>
      <div className="pc-actions" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <button
          className="action"
          onClick={async () => {
            const p = await openDialog({ multiple: true });
            if (p) await offer(Array.isArray(p) ? p : [p]);
          }}
        >
          <PaperPlaneTilt size={20} weight="duotone" />
          {t('home.send')}
        </button>
        <button className="action" onClick={() => go({ kind: 'share' })}>
          <TextAa size={20} weight="duotone" />
          {t('home.write')}
        </button>
        <button className="action" onClick={() => go({ kind: 'share' })}>
          <ShareNetwork size={20} weight="duotone" />
          {t('home.sharing')}
        </button>
      </div>
    </div>
  );
}

function EmptyStage() {
  const t = useT();
  const go = useStore((s) => s.go);
  const paths = [
    { tab: 'usb' as const, icon: <Usb size={22} />, title: t('home.pathUsb'), sub: t('home.pathUsbSub') },
    { tab: 'wifi' as const, icon: <WifiHigh size={22} />, title: t('home.pathWifi'), sub: t('home.pathWifiSub') },
    { tab: 'browser' as const, icon: <Globe size={22} />, title: t('home.pathBrowser'), sub: t('home.pathBrowserSub') },
  ];
  return (
    <div className="home-empty">
      <div className="pedestal">
        <div className="ghost-phone">
          <DeviceMobile size={44} weight="thin" />
        </div>
      </div>
      <div style={{ display: 'grid', gap: 16 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 650, letterSpacing: '-0.02em' }}>{t('home.emptyTitle')}</h2>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            {t('home.emptyBody')}
          </p>
        </div>
        <div className="path-list">
          {paths.map((p) => (
            <button key={p.tab} className="path glass" onClick={() => go({ kind: 'connect', tab: p.tab })}>
              <span className="path-ico">{p.icon}</span>
              <span>
                <strong>{p.title}</strong>
                <span>{p.sub}</span>
              </span>
              <ArrowSquareOut size={18} className="faint" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface LedgerRow {
  key: string;
  at: number;
  dir: 'in' | 'out';
  name: string;
  device: string;
  size: number;
  done: number;
  state: 'running' | 'done' | 'error' | 'cancelled';
  error?: string | null;
  path?: string;
  cancel?: () => void;
  dismiss?: () => void;
}

function Ledger() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const transfers = useStore((s) => s.transfers);
  const received = useStore((s) => s.received);
  const devices = useStore((s) => s.devices);
  const seen = useStore((s) => s.seenAt);
  const dismiss = useStore((s) => s.dismissTransfer);

  const rows = useMemo<LedgerRow[]>(() => {
    const name = (serial: string) => {
      const d = devices.find((x) => x.serial === serial);
      return d ? deviceName(d) : serial;
    };
    const out: LedgerRow[] = [];
    for (const tr of Object.values(transfers)) {
      if (tr.kind === 'open' || tr.kind === 'drag') continue;
      const label = /^\d+ items$/.test(tr.label) ? t('tr.items', { n: tr.label.split(' ')[0] }) : tr.label;
      out.push({
        key: `t${tr.id}`,
        at: seen[`t${tr.id}`] ?? 0,
        dir: tr.kind === 'pull' ? 'in' : 'out',
        name: label,
        device: name(tr.serial),
        size: tr.total,
        done: tr.done,
        state: tr.state,
        error: tr.error,
        path: tr.outputs[0],
        cancel: tr.state === 'running' ? () => void api.cancelTransfer(tr.id) : undefined,
        dismiss: tr.state !== 'running' ? () => dismiss(tr.id) : undefined,
      });
    }
    for (const r of Object.values(received)) {
      out.push({
        key: `r${r.id}`,
        at: seen[`r${r.id}`] ?? 0,
        dir: 'in',
        name: r.name,
        device: r.phoneName,
        size: r.size || r.done,
        done: r.done,
        state: r.state,
        path: r.state === 'done' ? r.path : undefined,
      });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 8);
  }, [transfers, received, devices, seen, t, dismiss]);

  return (
    <section className="ledger glass">
      <div className="ledger-head">
        <h2>{t('home.ledger')}</h2>
      </div>
      <div className="lrow lcols" aria-hidden="true">
        <span />
        <span>{t('home.colFile')}</span>
        <span className="lcell dev">{t('home.colPhone')}</span>
        <span className="lcell">{t('home.colSize')}</span>
        <span className="lcell">{t('home.colState')}</span>
        <span />
      </div>
      {rows.length === 0 && <div className="ledger-empty">{t('home.ledgerEmpty')}</div>}
      {rows.map((r) => {
        const pct = r.size ? Math.min(100, (r.done / r.size) * 100) : 0;
        return (
          <div key={r.key} className="lrow">
            <span className={`dir${r.state === 'done' ? ' ok' : r.state === 'error' ? ' bad' : ''}`}>
              {r.dir === 'in' ? <ArrowDown size={16} weight="bold" /> : <ArrowUp size={16} weight="bold" />}
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="lname">{r.name}</div>
              <div className="lsub">
                {r.dir === 'in' ? t('home.fromPhone') : t('home.toPhone')} · {dateTime(r.at / 1000, lang)}
              </div>
            </div>
            <span className="lcell dev">{r.device}</span>
            <span className="lcell">{r.size ? bytes(r.size, lang) : ''}</span>
            <span className="lcell">
              {r.state === 'running' ? (
                <div className={`progress${r.size ? '' : ' indeterminate'}`}>
                  <div style={{ transform: `scaleX(${pct / 100})` }} />
                </div>
              ) : r.state === 'done' ? (
                <span className="state-done row" style={{ gap: 5 }}>
                  <CheckCircle size={15} weight="fill" />
                  {t('tr.done')}
                </span>
              ) : r.state === 'error' ? (
                <span className="state-error row" style={{ gap: 5 }} title={r.error ?? ''}>
                  <WarningCircle size={15} weight="fill" />
                  {t('tr.error')}
                </span>
              ) : (
                <span className="faint">{t('tr.cancelled')}</span>
              )}
            </span>
            <span className="lact">
              {r.path && (
                <>
                  <button className="icon-btn" title={t('tr.openFile')} onClick={() => void api.openPath(r.path!)}>
                    <ArrowSquareOut size={16} />
                  </button>
                  <button className="icon-btn" title={t('tr.show')} onClick={() => void api.reveal(r.path!)}>
                    <FolderOpen size={16} />
                  </button>
                </>
              )}
              {r.cancel && (
                <button className="icon-btn" title={t('tr.cancel')} onClick={r.cancel}>
                  <XCircle size={17} />
                </button>
              )}
              {r.dismiss && !r.path && (
                <button className="icon-btn" title={t('tr.dismiss')} onClick={r.dismiss}>
                  <X size={15} />
                </button>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
}

export function HomePage() {
  const t = useT();
  const devices = useStore((s) => s.devices);
  const phones = useStore((s) => s.sharePhones);
  const info = useStore((s) => s.info);
  const browsers = phones.filter((p) => p.approved);
  const count = devices.length + browsers.length;
  // One size ramp: the more phones on the stage, the smaller each live one;
  // locked or offline phones stand a step smaller still (idleSize).
  const size = count <= 1 ? 158 : count === 2 ? 148 : 132;
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="home">
      <div className="home-top">
        <h1>{t('home.title')}</h1>
        <span className="spacer" />
        {info && (
          <span className="pc">
            <Desktop size={16} />
            {info.pcName}
          </span>
        )}
      </div>
      {count === 0 ? (
        <EmptyStage />
      ) : (
        <div className="stage">
          {devices.map((d) => (
            <PhoneCard key={d.serial} device={d} size={size} />
          ))}
          {browsers.map((p) => (
            <BrowserPhoneCard key={p.id} phone={p} size={size} />
          ))}
        </div>
      )}
      <Ledger />
    </div>
  );
}
