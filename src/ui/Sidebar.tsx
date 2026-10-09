import { DeviceMobile, GearSix, Plus, ShareNetwork, WarningCircle } from '@phosphor-icons/react';
import { deviceName, useStore, useT } from '../store';
import type { Device } from '../lib/api';
import { Logo } from './kit';

function DeviceItem({ d, active, onClick }: { d: Device; active: boolean; onClick: () => void }) {
  const t = useT();
  const ok = d.state === 'device';
  const sub =
    d.state === 'unauthorized' || d.state === 'authorizing'
      ? t('dev.unauthorized')
      : d.state === 'offline'
        ? t('dev.offline')
        : !d.ready
          ? t('dev.reading')
          : [t(`dev.${d.connection}`), d.battery != null ? t('dev.battery', { n: d.battery }) : null].filter(Boolean).join(' · ');
  return (
    <button className={`nav-item${active ? ' active' : ''}`} onClick={onClick}>
      <div className="nav-icon">{ok ? <DeviceMobile size={18} /> : <WarningCircle size={18} color="var(--warn)" />}</div>
      <span className="nav-text">
        <span className="nav-title">{deviceName(d)}</span>
        <span className={`nav-sub${ok ? '' : ' warn'}`}>
          {ok && <span className="dot ok" />}
          {sub}
        </span>
      </span>
    </button>
  );
}

export function Sidebar() {
  const t = useT();
  const devices = useStore((s) => s.devices);
  const route = useStore((s) => s.route);
  const go = useStore((s) => s.go);
  const phones = useStore((s) => s.sharePhones);
  const requests = phones.filter((p) => !p.approved).length;
  const online = phones.filter((p) => p.approved && p.online).length;

  return (
    <aside className="sidebar">
      <div className="brand">
        <Logo />
        <span className="brand-name">Köprü</span>
      </div>
      <div className="side-label">{t('nav.phones')}</div>
      <div className="side-scroll">
        {devices.length === 0 && <div className="side-empty">{t('nav.noPhones')}</div>}
        {devices.map((d) => (
          <DeviceItem
            key={d.serial}
            d={d}
            active={route.kind === 'device' && route.serial === d.serial}
            onClick={() => go({ kind: 'device', serial: d.serial })}
          />
        ))}
        <button className={`connect-btn${route.kind === 'connect' ? ' active' : ''}`} onClick={() => go({ kind: 'connect' })}>
          <Plus size={16} weight="bold" />
          {t('nav.connect')}
        </button>

        <div className="side-label" style={{ padding: '18px 10px 6px' }}>
          {t('nav.share')}
        </div>
        <button className={`nav-item${route.kind === 'share' ? ' active' : ''}`} onClick={() => go({ kind: 'share' })}>
          <div className="nav-icon">
            <ShareNetwork size={18} />
          </div>
          <span className="nav-text">
            <span className="nav-title">{t('nav.share')}</span>
            <span className="nav-sub">
              {online > 0 && <span className="dot ok" />}
              {t('nav.shareSub')}
            </span>
          </span>
          {requests > 0 && <span className="badge">{requests}</span>}
        </button>
      </div>
      <div className="side-foot">
        <button className={`nav-item${route.kind === 'settings' ? ' active' : ''}`} onClick={() => go({ kind: 'settings' })}>
          <div className="nav-icon">
            <GearSix size={18} />
          </div>
          <span className="nav-title">{t('nav.settings')}</span>
        </button>
      </div>
    </aside>
  );
}
