import { useEffect } from 'react';
import { BellSlash, BellSimple } from '@phosphor-icons/react';
import { api, type Device } from '../lib/api';
import { dateTime } from '../lib/format';
import { errorText } from '../i18n';
import type { T } from '../i18n';
import { useStore, useT } from '../store';
import { Empty } from './kit';
import { AppAvatar } from './Phone';

export function ago(t: T, ms: number, lang: string): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return t('notif.now');
  if (diff < 3_600_000) return t('notif.minutes', { n: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t('notif.hours', { n: Math.floor(diff / 3_600_000) });
  return dateTime(ms / 1000, lang);
}

function prettyPackage(pkg: string): string {
  const last = pkg.split('.').pop() ?? pkg;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

export function NotifPanel({ device }: { device: Device }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const all = useStore((s) => s.notifications);
  const names = useStore((s) => s.appNames[device.serial]);
  const setAppNames = useStore((s) => s.setAppNames);
  const list = all.filter((n) => n.serial === device.serial);

  // App names make the list readable; read them once per phone.
  useEffect(() => {
    if (names || device.state !== 'device') return;
    api
      .appsList(device.serial)
      .then((apps) => setAppNames(device.serial, Object.fromEntries(apps.map((a) => [a.package, a.name]))))
      .catch(() => {});
  }, [names, device.serial, device.state, setAppNames]);

  if (settings && !settings.phoneNotifications) {
    return (
      <Empty icon={<BellSlash size={26} />} title={t('notif.off')}>
        <button className="btn primary sm" style={{ marginTop: 6 }} onClick={async () => setSettings(await api.settingsSet({ ...settings, phoneNotifications: true }))}>
          {t('notif.turnOn')}
        </button>
      </Empty>
    );
  }

  if (!list.length) {
    return (
      <Empty icon={<BellSimple size={26} />} title={t('notif.empty')}>
        {t('notif.emptyHint')}
      </Empty>
    );
  }

  return (
    <div className="notifs">
      {list.map((n) => {
        const app = names?.[n.package] ?? prettyPackage(n.package);
        return (
          <button
            key={`${n.key}${n.when}`}
            className="notif"
            title={t('notif.open')}
            onClick={() => void api.appAction(device.serial, n.package, 'launch').catch((e) => toast('error', errorText(t, e)))}
          >
            <AppAvatar name={app} pkg={n.package} />
            <div style={{ minWidth: 0 }}>
              <div className="notif-app">{app}</div>
              {n.title && <div className="notif-title">{n.title}</div>}
              {n.text && <div className="notif-text">{n.text}</div>}
            </div>
            <span className="notif-time">{ago(t, n.when, lang)}</span>
          </button>
        );
      })}
    </div>
  );
}
