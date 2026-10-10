import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { ArrowRight, CaretRight, CheckCircle, DeviceMobile, Globe, Lightbulb, QrCode, Usb, WarningCircle, WifiHigh } from '@phosphor-icons/react';
import { api, type PairStatus } from '../lib/api';
import { errorText } from '../i18n';
import { deviceName, useStore, useT } from '../store';
import { Qr } from './kit';

type Method = 'usb' | 'wifi' | 'browser';

function UsbGuide() {
  const t = useT();
  const devices = useStore((s) => s.devices);
  const go = useStore((s) => s.go);
  const usb = devices.filter((d) => d.connection !== 'wifi');
  const waiting = usb.find((d) => d.state === 'unauthorized' || d.state === 'authorizing');
  const ready = usb.find((d) => d.state === 'device');
  return (
    <div className="split">
      <div className="block" style={{ display: 'grid', gap: 18 }}>
        <ol className="steps">
          {[t('connect.step.devOptions'), t('connect.step.usbDebug'), t('connect.step.plug'), t('connect.step.allow')].map((text, i) => {
            // Only the next decision stands out; finished steps step back.
            const state = ready ? 'done' : waiting ? (i < 3 ? 'done' : 'now') : '';
            return (
              <li key={i} className={state}>
                {text}
              </li>
            );
          })}
        </ol>
        <span className="faint" style={{ fontSize: 12.5 }}>
          {t('connect.once')}
        </span>
        <details className="tips">
          <summary>
            <CaretRight size={13} weight="bold" style={{ transition: 'transform .15s' }} />
            <Lightbulb size={15} />
            {t('connect.tips')}
          </summary>
          <ul>
            <li>{t('connect.tip.samsung')}</li>
            <li>{t('connect.tip.xiaomi')}</li>
            <li>{t('connect.tip.oppo')}</li>
            <li>{t('connect.tip.cable')}</li>
          </ul>
        </details>
      </div>
      <div className="block" style={{ display: 'grid', gap: 14 }}>
        {ready ? (
          <div className="status-box ok">
            <CheckCircle size={26} color="var(--ok)" weight="fill" />
            <div style={{ flex: 1 }}>
              <strong>{t('connect.found', { name: deviceName(ready) })}</strong>
            </div>
            <button className="btn primary sm" onClick={() => go({ kind: 'device', serial: ready.serial })}>
              {t('connect.open')}
              <ArrowRight size={15} weight="bold" />
            </button>
          </div>
        ) : waiting ? (
          <div className="status-box warn">
            <WarningCircle size={26} color="var(--warn)" weight="fill" />
            <div>
              <strong>{t('connect.authorize')}</strong>
              <div className="muted" style={{ fontSize: 13 }}>
                {t('device.unauthorizedBody')}
              </div>
            </div>
          </div>
        ) : (
          <div className="status-box">
            <span className="pulse" />
            <div>
              <strong>{t('connect.waiting')}</strong>
              <div className="muted" style={{ fontSize: 13 }}>
                {t('connect.waitingHint')}
              </div>
            </div>
          </div>
        )}
        <div className="notice">
          <WifiHigh size={17} />
          <span>{t('wifi.tipUsb')}</span>
        </div>
      </div>
    </div>
  );
}

function WifiGuide() {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const toast = useStore((s) => s.toast);
  const [tab, setTab] = useState<'qr' | 'code' | 'address'>('qr');
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState<PairStatus | null>(null);
  const [addr, setAddr] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const un = listen<PairStatus>('pair-status', (e) => setStatus(e.payload));
    return () => {
      void un.then((f) => f());
      void api.pairCancel();
    };
  }, []);

  const newQr = async () => {
    setStatus(null);
    setQr(await api.pairQrStart());
  };

  useEffect(() => {
    if (tab === 'qr') void newQr();
    else void api.pairCancel();
  }, [tab]);

  const pairCode = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const connected = await api.pairCode(addr, code);
      setStatus({ step: connected ? 'done' : 'need-address', message: null, serial: connected });
      if (!connected) setTab('address');
    } catch (e) {
      setStatus({ step: 'error', message: errorText(t, e), serial: null });
    } finally {
      setBusy(false);
    }
  };

  const connect = async (a: string) => {
    setBusy(true);
    try {
      await api.wifiConnect(a);
      setStatus({ step: 'done', message: null, serial: a });
    } catch (e) {
      toast('error', errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const statusText = status
    ? {
        waiting: t('wifi.status.waiting'),
        pairing: t('wifi.status.pairing'),
        connecting: t('wifi.status.connecting'),
        done: t('wifi.status.done'),
        error: t('wifi.status.error'),
        'need-address': t('wifi.status.needAddress'),
      }[status.step]
    : t('wifi.status.waiting');

  const statusBox = (
    <div className={`status-box${status?.step === 'done' ? ' ok' : status?.step === 'error' ? ' warn' : ''}`}>
      {status?.step === 'done' ? (
        <CheckCircle size={24} color="var(--ok)" weight="fill" />
      ) : status?.step === 'error' ? (
        <WarningCircle size={24} color="var(--warn)" weight="fill" />
      ) : status?.step === 'pairing' || status?.step === 'connecting' ? (
        <div className="spinner" />
      ) : (
        <span className="pulse" />
      )}
      <div style={{ minWidth: 0 }}>
        <strong>{statusText}</strong>
        {status?.step === 'error' && status.message && (
          <div className="muted selectable" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>
            {status.message === 'MDNS_UNAVAILABLE' ? t('wifi.mdns') : errorText(t, status.message)}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="seg" style={{ justifySelf: 'start' }}>
        <button className={tab === 'qr' ? 'active' : ''} onClick={() => setTab('qr')}>
          <QrCode size={16} />
          {t('wifi.tab.qr')}
        </button>
        <button className={tab === 'code' ? 'active' : ''} onClick={() => setTab('code')}>
          {t('wifi.tab.code')}
        </button>
        <button className={tab === 'address' ? 'active' : ''} onClick={() => setTab('address')}>
          {t('wifi.tab.address')}
        </button>
      </div>

      {tab === 'qr' && (
        <div className="block" style={{ display: 'flex', gap: 28, alignItems: 'center', flexWrap: 'wrap' }}>
          {qr ? <Qr text={qr} /> : <div className="qr" />}
          <div style={{ flex: 1, minWidth: 260, display: 'grid', gap: 16 }}>
            <ol className="steps">
              <li>{t('wifi.step1')}</li>
              <li>{t('connect.step.devOptions')}</li>
              <li>{t('wifi.step2')}</li>
              <li>{t('wifi.step3')}</li>
            </ol>
            {statusBox}
            <div className="row">
              <button className="btn sm" onClick={() => void newQr()}>
                <QrCode size={15} />
                {t('wifi.newQr')}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'code' && (
        <div className="block" style={{ display: 'grid', gap: 14, maxWidth: 560 }}>
          <span className="muted">{t('wifi.codeHelp')}</span>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 2 }}>
              <label className="field-label">{t('wifi.addrLabel')}</label>
              <input className="input mono" placeholder="192.168.1.20:37011" value={addr} onChange={(e) => setAddr(e.target.value)} />
            </div>
            <div style={{ flex: 1 }}>
              <label className="field-label">{t('wifi.codeLabel')}</label>
              <input className="input mono" placeholder="123456" inputMode="numeric" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <button className="btn primary" disabled={busy || !addr.trim() || code.replace(/\D/g, '').length !== 6} onClick={pairCode}>
              {busy ? <div className="spinner" style={{ width: 14, height: 14 }} /> : null}
              {t('wifi.pair')}
            </button>
          </div>
          {status && statusBox}
        </div>
      )}

      {tab === 'address' && (
        <div className="block" style={{ display: 'grid', gap: 14, maxWidth: 560 }}>
          <span className="muted">{t('wifi.addrHelp')}</span>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (addr.trim()) void connect(addr.trim());
            }}
          >
            <input className="input mono" placeholder="192.168.1.20:5555" value={addr} onChange={(e) => setAddr(e.target.value)} />
            <button className="btn primary" type="submit" disabled={busy || !addr.trim()}>
              {t('wifi.connect')}
            </button>
          </form>
          {!!settings?.recentWifi.length && (
            <div style={{ display: 'grid', gap: 8 }}>
              <span className="field-label">{t('wifi.recent')}</span>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {settings.recentWifi.map((a) => (
                  <button key={a} className="chip mono" onClick={() => void connect(a)} disabled={busy}>
                    {a}
                  </button>
                ))}
              </div>
            </div>
          )}
          {status?.step === 'done' && statusBox}
        </div>
      )}
    </div>
  );
}

export function ConnectPage({ initial }: { initial?: 'usb' | 'wifi' | 'browser' }) {
  const t = useT();
  const go = useStore((s) => s.go);
  const [method, setMethod] = useState<Method>(initial ?? 'usb');

  const methods: { id: Method; icon: React.ReactNode; title: string; tag: string; desc: string }[] = [
    { id: 'usb', icon: <Usb size={22} />, title: t('connect.usb.title'), tag: t('connect.usb.tag'), desc: t('connect.usb.desc') },
    { id: 'wifi', icon: <WifiHigh size={22} />, title: t('connect.wifi.title'), tag: t('connect.wifi.tag'), desc: t('connect.wifi.desc') },
    { id: 'browser', icon: <Globe size={22} />, title: t('connect.browser.title'), tag: t('connect.browser.tag'), desc: t('connect.browser.desc') },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('connect.title')}</h1>
          <p>{t('connect.lead')}</p>
        </div>
      </div>
      <div className="connect-grid">
        {methods.map((m) => (
          <button key={m.id} className={`method glass${method === m.id ? ' active' : ''}`} onClick={() => setMethod(m.id)}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="method-icon">{m.icon}</div>
              <span className={`tag${method === m.id ? ' accent' : ''}`}>{m.tag}</span>
            </div>
            <h3>{m.title}</h3>
            <p>{m.desc}</p>
          </button>
        ))}
      </div>
      {method === 'usb' && <UsbGuide />}
      {method === 'wifi' && <WifiGuide />}
      {method === 'browser' && (
        <div className="block" style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <div className="method-icon" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            <DeviceMobile size={22} />
          </div>
          <div style={{ flex: 1, minWidth: 260 }}>
            <strong>{t('share.lead')}</strong>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              {t('share.step1')} {t('share.step2')} {t('share.step3')}
            </div>
          </div>
          <button className="btn primary" onClick={() => go({ kind: 'share' })}>
            {t('connect.browser.go')}
            <ArrowRight size={15} weight="bold" />
          </button>
        </div>
      )}
    </div>
  );
}
