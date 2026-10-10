import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { PlugsConnected } from '@phosphor-icons/react';
import { api, setBridge, type Device, type PhoneNotification, type Received, type SharePhone, type TextItem, type Transfer } from './lib/api';
import { deliverDrop, dropTargetAt } from './lib/drop';
import { errorText } from './i18n';
import { tNow, useStore, useT } from './store';
import { ConnectPage } from './ui/ConnectPage';
import { DevicePage } from './ui/DevicePage';
import { HomePage } from './ui/HomePage';
import { Empty } from './ui/kit';
import { ShareRequest, Toasts, TransferDock } from './ui/Overlays';
import { Rail } from './ui/Rail';
import { SettingsPage } from './ui/SettingsPage';
import { SharePage } from './ui/SharePage';

export function useTheme() {
  const theme = useStore((s) => s.settings?.theme ?? 'dark');
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (mq.matches ? 'light' : 'dark') : theme;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  const lang = useStore((s) => s.lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
}

/** Files dragged in from Explorer arrive through Tauri with their paths. */
export function useFileDrops() {
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      const st = useStore.getState();
      const p = e.payload;
      // Köprü's own drag-out passing over its window is not a drop.
      if (st.selfDrag) return;
      if (p.type === 'leave') {
        st.setDragOver(null);
        return;
      }
      const dpr = window.devicePixelRatio || 1;
      const target = dropTargetAt(p.position.x / dpr, p.position.y / dpr);
      if (p.type === 'drop') {
        st.setDragOver(null);
        if (target) deliverDrop(target, p.paths);
      } else {
        st.setDragOver(target);
      }
    });
    return () => void un.then((f) => f());
  }, []);
}

/** App info, settings and the live device list (every window needs them). */
export function useCore(onDevices?: (list: Device[]) => void) {
  useEffect(() => {
    const s = useStore.getState();
    const unlisten: Promise<() => void>[] = [];
    void (async () => {
      const info = await api.appInfo();
      setBridge(info.bridgePort, info.bridgeToken);
      s.setInfo(info);
      s.setSettings(await api.settingsGet());
      const list = await api.devices();
      s.setDevices(list);
      onDevices?.(list);
    })();
    unlisten.push(
      listen<Device[]>('devices', (e) => {
        useStore.getState().setDevices(e.payload);
        onDevices?.(e.payload);
      }),
    );
    unlisten.push(listen<Transfer>('transfer', (e) => useStore.getState().upsertTransfer(e.payload)));
    return () => {
      for (const u of unlisten) void u.then((f) => f());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

function useMainEvents() {
  useEffect(() => {
    const unlisten: Promise<() => void>[] = [];
    void (async () => {
      const st = useStore.getState();
      st.setSharePhones(await api.sharePhones());
      st.setNotifications(await api.phoneNotifications());
      const info = await api.appInfo();
      if (info.adbError) st.toast('error', `${tNow()('err.adb')} ${info.adbError}`);
    })();
    unlisten.push(
      listen<SharePhone[]>('share-phones', (e) => {
        const st = useStore.getState();
        st.setSharePhones(e.payload);
        for (const r of st.shareRequests) {
          if (!e.payload.some((p) => p.id === r.id && !p.approved)) st.dropShareRequest(r.id);
        }
      }),
    );
    unlisten.push(listen<SharePhone>('share-request', (e) => useStore.getState().addShareRequest(e.payload)));
    unlisten.push(
      listen<Received>('share-received', (e) => {
        const st = useStore.getState();
        const before = st.received[e.payload.id];
        st.upsertReceived(e.payload);
        if (e.payload.state === 'done' && before?.state !== 'done') {
          st.toast('ok', `${e.payload.phoneName}: ${e.payload.name}`, {
            label: tNow()('tr.show'),
            run: () => void api.reveal(e.payload.path),
          });
        }
      }),
    );
    unlisten.push(
      listen<TextItem>('share-text', (e) => {
        const st = useStore.getState();
        st.addText(e.payload);
        if (e.payload.from !== 'pc') st.toast('info', e.payload.text.slice(0, 140));
      }),
    );
    unlisten.push(listen<string>('phone-clipboard', (e) => useStore.getState().addPhoneClip(e.payload)));
    unlisten.push(listen<PhoneNotification[]>('phone-notifications', (e) => useStore.getState().setNotifications(e.payload)));
    unlisten.push(
      listen<{ serial: string; open: boolean }>('mirror-window', (e) => useStore.getState().setPoppedOut(e.payload.serial, e.payload.open)),
    );
    unlisten.push(listen<string>('adb-error', (e) => useStore.getState().toast('error', `${tNow()('err.adb')} ${e.payload}`)));
    unlisten.push(listen<string>('open-guarded', (e) => useStore.getState().toast('info', tNow()('open.guarded', { name: e.payload }))));
    return () => {
      for (const u of unlisten) void u.then((f) => f());
    };
  }, []);
}

export function App() {
  const t = useT();
  const route = useStore((s) => s.route);
  const devices = useStore((s) => s.devices);
  const lastDevice = useStore((s) => s.lastDevice);
  const fullscreen = useStore((s) => s.fullscreen);
  const go = useStore((s) => s.go);
  useTheme();
  useFileDrops();
  useMainEvents();
  useCore((list) => {
    // A phone that connects while the user waits on the connect page opens itself.
    const st = useStore.getState();
    const ready = list.filter((d) => d.state === 'device').map((d) => d.serial);
    const known = knownReady;
    const fresh = ready.filter((serial) => !known.has(serial));
    knownReady = new Set(ready);
    if (!primed) {
      primed = true;
      return;
    }
    if (fresh.length && st.route.kind === 'connect') st.go({ kind: 'device', serial: fresh[0] });
  });

  // Errors nobody caught still deserve a message.
  useEffect(() => {
    const onErr = (e: PromiseRejectionEvent) => useStore.getState().toast('error', errorText(tNow(), e.reason));
    window.addEventListener('unhandledrejection', onErr);
    return () => window.removeEventListener('unhandledrejection', onErr);
  }, []);

  const kept = devices.find((d) => d.serial === lastDevice);
  const current = route.kind === 'device' ? devices.find((d) => d.serial === route.serial) : undefined;

  return (
    <div className={`app${fullscreen ? ' fullscreen' : ''}`}>
      <Rail />
      <main className="main">
        {kept && (
          <div className={route.kind === 'device' && route.serial === kept.serial ? '' : 'hidden'} style={{ height: '100%' }}>
            <DevicePage key={kept.serial} device={kept} />
          </div>
        )}
        {route.kind === 'device' && !current && (
          <div className="page">
            <Empty icon={<PlugsConnected size={26} />} title={t('device.gone')}>
              <button className="btn primary" style={{ marginTop: 6 }} onClick={() => go({ kind: 'home' })}>
                {t('nav.home')}
              </button>
            </Empty>
          </div>
        )}
        {route.kind === 'home' && <HomePage />}
        {route.kind === 'connect' && <ConnectPage initial={route.tab} />}
        {route.kind === 'share' && <SharePage />}
        {route.kind === 'settings' && <SettingsPage />}
      </main>
      <TransferDock />
      <Toasts />
      <ShareRequest />
    </div>
  );
}

let knownReady = new Set<string>();
let primed = false;
