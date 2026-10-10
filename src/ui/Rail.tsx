import { DeviceMobile, GearSix, House, Plus, ShareNetwork, WarningCircle } from '@phosphor-icons/react';
import { deviceName, useStore, useT } from '../store';
import { Logo } from './kit';

/** Slim glass navigation: home, each phone, Wi-Fi sharing, settings. */
export function Rail() {
  const t = useT();
  const devices = useStore((s) => s.devices);
  const route = useStore((s) => s.route);
  const go = useStore((s) => s.go);
  const phones = useStore((s) => s.sharePhones);
  const requests = phones.filter((p) => !p.approved).length;
  const online = phones.some((p) => p.approved && p.online);

  return (
    <nav className="rail" aria-label="Köprü">
      <Logo size={40} className="rail-logo" />
      <div className="rail-scroll">
        <button className={`rail-item${route.kind === 'home' ? ' active' : ''}`} onClick={() => go({ kind: 'home' })}>
          <span className="rail-ico">
            <House size={21} weight={route.kind === 'home' ? 'fill' : 'regular'} />
          </span>
          <span className="rail-label">{t('nav.home')}</span>
        </button>
        <span className="rail-sep" />
        {devices.map((d) => {
          const active = route.kind === 'device' && route.serial === d.serial;
          const ok = d.state === 'device';
          return (
            <button
              key={d.serial}
              className={`rail-item${active ? ' active' : ''}`}
              onClick={() => go({ kind: 'device', serial: d.serial })}
              title={deviceName(d)}
            >
              <span className="rail-ico">
                {ok ? <DeviceMobile size={21} weight={active ? 'fill' : 'regular'} /> : <WarningCircle size={21} />}
                <span className={`rail-dot${ok ? ' ok' : ' warn'}`} />
              </span>
              <span className="rail-label">{deviceName(d).split(' ')[0]}</span>
            </button>
          );
        })}
        <button
          className={`rail-item rail-add${route.kind === 'connect' ? ' active' : ''}`}
          onClick={() => go({ kind: 'connect' })}
          title={t('nav.connect')}
        >
          <span className="rail-ico">
            <Plus size={19} weight="bold" />
          </span>
          <span className="rail-label">{t('nav.add')}</span>
        </button>
        <span className="rail-sep" />
        <button className={`rail-item${route.kind === 'share' ? ' active' : ''}`} onClick={() => go({ kind: 'share' })} title={t('nav.share')}>
          <span className="rail-ico">
            <ShareNetwork size={21} weight={route.kind === 'share' ? 'fill' : 'regular'} />
            {requests > 0 ? <span className="rail-badge">{requests}</span> : online && <span className="rail-dot ok" />}
          </span>
          <span className="rail-label">{t('nav.shareShort')}</span>
        </button>
      </div>
      <button className={`rail-item${route.kind === 'settings' ? ' active' : ''}`} onClick={() => go({ kind: 'settings' })}>
        <span className="rail-ico">
          <GearSix size={21} weight={route.kind === 'settings' ? 'fill' : 'regular'} />
        </span>
        <span className="rail-label">{t('nav.settings')}</span>
      </button>
    </nav>
  );
}
