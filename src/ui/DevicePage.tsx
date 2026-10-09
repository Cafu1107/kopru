import { useState } from 'react';
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Cpu,
  Folders,
  HardDrives,
  Images,
  LinkBreak,
  Plug,
  TextAa,
  WarningCircle,
  WifiHigh,
} from '@phosphor-icons/react';
import { api, type Device } from '../lib/api';
import { bytes } from '../lib/format';
import { errorText } from '../i18n';
import { deviceName, useStore, useT } from '../store';
import { FilesPanel } from './FilesPanel';
import { GalleryPanel } from './GalleryPanel';
import { MirrorView } from './MirrorView';
import { TextPanel } from './TextPanel';
import { Empty } from './kit';

type Tab = 'files' | 'gallery' | 'text';

function Battery({ d }: { d: Device }) {
  const t = useT();
  if (d.battery == null) return null;
  const Icon = d.charging ? BatteryCharging : d.battery > 60 ? BatteryFull : d.battery > 25 ? BatteryMedium : BatteryLow;
  return (
    <span>
      <Icon size={15} color={d.battery <= 15 && !d.charging ? 'var(--bad)' : undefined} />
      {t('dev.battery', { n: d.battery })}
    </span>
  );
}

export function DevicePage({ device }: { device: Device }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const [tab, setTabState] = useState<Tab>('files');
  // Panels stay mounted once opened, so the gallery is not scanned again.
  const [seen, setSeen] = useState<Set<Tab>>(new Set(['files']));
  const setTab = (t: Tab) => {
    setTabState(t);
    setSeen((s) => new Set(s).add(t));
  };
  const [switching, setSwitching] = useState(false);
  const ready = device.state === 'device';

  const dropOnScreen = async (paths: string[]) => {
    const apks = paths.filter((p) => p.toLowerCase().endsWith('.apk'));
    const rest = paths.filter((p) => !p.toLowerCase().endsWith('.apk'));
    try {
      for (const apk of apks) await api.installApk(device.serial, apk);
      if (rest.length) await api.push(device.serial, rest, '/sdcard/Download');
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const toWifi = async () => {
    setSwitching(true);
    try {
      const addr = await api.usbToWifi(device.serial);
      toast('ok', t('device.toWifiDone', { addr }));
    } catch (e) {
      toast('error', errorText(t, e));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className="device">
      <header className="device-head">
        <div className="nav-icon" style={{ width: 42, height: 42, borderRadius: 12 }}>
          {device.connection === 'wifi' ? <WifiHigh size={20} /> : <Plug size={20} />}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1>{deviceName(device)}</h1>
          <div className="device-meta">
            <span>
              {device.connection === 'wifi' ? <WifiHigh size={14} /> : <Plug size={14} />}
              {t(`dev.${device.connection}`)}
            </span>
            {device.android && (
              <span>
                <Cpu size={14} />
                {t('device.android', { v: device.android })}
              </span>
            )}
            <Battery d={device} />
            {device.storageFree != null && (
              <span>
                <HardDrives size={14} />
                {t('device.free', { free: bytes(device.storageFree, lang) })}
              </span>
            )}
          </div>
        </div>
        {ready && device.connection === 'usb' && (
          <button className="btn sm" onClick={toWifi} disabled={switching} title={t('device.toWifiHint')}>
            {switching ? <div className="spinner" style={{ width: 14, height: 14 }} /> : <WifiHigh size={16} />}
            {t('device.toWifi')}
          </button>
        )}
        {device.connection === 'wifi' && (
          <button className="btn sm ghost" onClick={() => void api.wifiDisconnect(device.serial)}>
            <LinkBreak size={16} />
            {t('device.disconnect')}
          </button>
        )}
      </header>

      <div className="device-body">
        {ready ? (
          <MirrorView device={device} onDropFiles={(p) => void dropOnScreen(p)} />
        ) : (
          <div className="mirror-col" />
        )}
        <section className="panel">
          <div className="panel-tabs">
            <div className="seg">
              <button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>
                <Folders size={16} />
                {t('tabs.files')}
              </button>
              <button className={tab === 'gallery' ? 'active' : ''} onClick={() => setTab('gallery')}>
                <Images size={16} />
                {t('tabs.gallery')}
              </button>
              <button className={tab === 'text' ? 'active' : ''} onClick={() => setTab('text')}>
                <TextAa size={16} />
                {t('tabs.text')}
              </button>
            </div>
          </div>
          <div className="panel-body">
            {!ready ? (
              <Empty
                icon={<WarningCircle size={26} color="var(--warn)" />}
                title={device.state === 'unauthorized' ? t('device.unauthorizedTitle') : t('device.offlineTitle')}
              >
                {device.state === 'unauthorized' ? t('device.unauthorizedBody') : t('device.offlineBody')}
              </Empty>
            ) : (
              <>
                <div className={tab === 'files' ? '' : 'hidden'} style={{ height: '100%' }}>
                  <FilesPanel device={device} />
                </div>
                {seen.has('gallery') && (
                  <div className={tab === 'gallery' ? '' : 'hidden'} style={{ height: '100%' }}>
                    <GalleryPanel device={device} />
                  </div>
                )}
                {seen.has('text') && (
                  <div className={tab === 'text' ? '' : 'hidden'} style={{ height: '100%' }}>
                    <TextPanel device={device} />
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
