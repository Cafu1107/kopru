import { useEffect, useState } from 'react';
import {
  AppWindow,
  BatteryCharging,
  BellSimple,
  Camera,
  DeviceMobile,
  Folders,
  HardDrives,
  Images,
  LinkBreak,
  PictureInPicture,
  TextAa,
  Usb,
  WarningCircle,
  WifiHigh,
} from '@phosphor-icons/react';
import { api, type Device } from '../lib/api';
import { bytes } from '../lib/format';
import { errorText } from '../i18n';
import { deviceName, useStore, useT } from '../store';
import { AppsPanel } from './AppsPanel';
import { FilesPanel } from './FilesPanel';
import { GalleryPanel } from './GalleryPanel';
import { Empty } from './kit';
import { MirrorView } from './MirrorView';
import { NotifPanel } from './NotifPanel';
import { DeviceObject } from './Phone';
import { TextPanel } from './TextPanel';

type Tab = 'files' | 'gallery' | 'apps' | 'notifs' | 'text';

export function DevicePage({ device }: { device: Device }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const route = useStore((s) => s.route);
  const poppedOut = useStore((s) => s.poppedOut.includes(device.serial));
  const notifCount = useStore((s) => s.notifications.filter((n) => n.serial === device.serial).length);
  const [tab, setTabState] = useState<Tab>('files');
  const [seen, setSeen] = useState<Set<Tab>>(new Set(['files']));
  const [stage, setStage] = useState<'screen' | 'camera'>('screen');
  const [autoStart, setAutoStart] = useState(false);
  const [switching, setSwitching] = useState(false);
  const ready = device.state === 'device';

  const setTab = (next: Tab) => {
    setTabState(next);
    setSeen((s) => new Set(s).add(next));
  };

  // Home page quick actions pick the tab or start the screen.
  useEffect(() => {
    if (route.kind !== 'device' || route.serial !== device.serial) return;
    if (route.tab) setTab(route.tab);
    if (route.start) {
      setStage('screen');
      setAutoStart(true);
    }
  }, [route, device.serial]);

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

  const popout = () => void api.mirrorWindow(device.serial, deviceName(device)).catch((e) => toast('error', errorText(t, e)));

  const switcher = (
    <div className="seg">
      <button className={stage === 'screen' ? 'active' : ''} onClick={() => setStage('screen')}>
        <DeviceMobile size={16} />
        {t('device.screen')}
      </button>
      <button className={stage === 'camera' ? 'active' : ''} onClick={() => setStage('camera')} disabled={(device.sdk ?? 99) < 31} title={(device.sdk ?? 99) < 31 ? t('camera.unsupported') : undefined}>
        <Camera size={16} />
        {t('device.camera')}
      </button>
    </div>
  );

  const tabs: { id: Tab; icon: React.ReactNode; label: string; count?: number }[] = [
    { id: 'files', icon: <Folders size={17} />, label: t('tabs.files') },
    { id: 'gallery', icon: <Images size={17} />, label: t('tabs.gallery') },
    { id: 'apps', icon: <AppWindow size={17} />, label: t('tabs.apps') },
    { id: 'notifs', icon: <BellSimple size={17} />, label: t('tabs.notifs'), count: notifCount },
    { id: 'text', icon: <TextAa size={17} />, label: t('tabs.text') },
  ];

  return (
    <div className="device">
      <header className="dev-top">
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1>{deviceName(device)}</h1>
          <div className="dev-meta">
            <span className="tag">
              {device.connection === 'wifi' ? <WifiHigh size={13} /> : <Usb size={13} />}
              {t(`dev.${device.connection}`)}
            </span>
            {device.android && <span className="tag">{t('device.android', { v: device.android })}</span>}
            {device.battery != null && (
              <span className={`tag${device.battery <= 15 && !device.charging ? ' warn' : ''}`}>
                {device.charging && <BatteryCharging size={13} />}
                {t('dev.battery', { n: device.battery })}
              </span>
            )}
            {device.storageFree != null && (
              <span className="tag">
                <HardDrives size={13} />
                {t('device.free', { free: bytes(device.storageFree, lang) })}
              </span>
            )}
          </div>
        </div>
        {ready && (
          <button className="btn sm" onClick={popout} title={t('device.popout')}>
            <PictureInPicture size={16} />
            {t('device.popout')}
          </button>
        )}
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

      <div className="dev-body">
        {!ready ? (
          <div className="mirror-col">
            <div />
            <div className="mirror-stage">
              <div className="mirror-placeholder pedestal">
                <DeviceObject width={230}>
                  <div className="screen-state">
                    <WarningCircle size={38} weight="duotone" />
                    <p>{device.state === 'unauthorized' ? t('device.unauthorizedTitle') : t('device.offlineTitle')}</p>
                  </div>
                </DeviceObject>
              </div>
            </div>
            <div />
          </div>
        ) : poppedOut && stage === 'screen' ? (
          <div className="mirror-col">
            <div className="stage-switch">{switcher}</div>
            <div className="mirror-stage">
              <div className="mirror-placeholder pedestal">
                <DeviceObject width={230}>
                  <div className="screen-state">
                    <PictureInPicture size={38} weight="duotone" />
                    <p>{t('device.popoutOpen')}</p>
                    <button className="btn primary sm" onClick={popout}>
                      {t('device.popoutShow')}
                    </button>
                  </div>
                </DeviceObject>
              </div>
            </div>
            <div />
          </div>
        ) : (
          <MirrorView
            key={`${stage}-${autoStart}`}
            device={device}
            kind={stage}
            top={switcher}
            autoStart={autoStart || stage === 'camera'}
            onDropFiles={(p) => void dropOnScreen(p)}
            onPopout={stage === 'screen' ? popout : undefined}
          />
        )}

        <section className="dev-panel sheet">
          <nav className="tabs">
            {tabs.map((x) => (
              <button key={x.id} className={tab === x.id ? 'active' : ''} title={x.label} onClick={() => setTab(x.id)}>
                {x.icon}
                <span className="tab-label">{x.label}</span>
                {!!x.count && <span className="count">{x.count}</span>}
              </button>
            ))}
          </nav>
          <div className="panel-body">
            {!ready ? (
              <Empty icon={<WarningCircle size={26} color="var(--warn)" />} title={device.state === 'unauthorized' ? t('device.unauthorizedTitle') : t('device.offlineTitle')}>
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
                {seen.has('apps') && (
                  <div className={tab === 'apps' ? '' : 'hidden'} style={{ height: '100%' }}>
                    <AppsPanel device={device} />
                  </div>
                )}
                {seen.has('notifs') && (
                  <div className={tab === 'notifs' ? '' : 'hidden'} style={{ height: '100%' }}>
                    <NotifPanel device={device} />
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
