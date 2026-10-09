import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { PlugsConnected } from '@phosphor-icons/react';
import { api, setBridge, type Device, type Received, type SharePhone, type TextItem, type Transfer } from './lib/api';
import { deliverDrop, dropTargetAt } from './lib/drop';
import { errorText } from './i18n';
import { tNow, useStore, useT } from './store';
import { ConnectPage } from './ui/ConnectPage';
import { DevicePage } from './ui/DevicePage';
import { Empty } from './ui/kit';
import { ShareRequest, Toasts, TransferDock } from './ui/Overlays';
import { SettingsPage } from './ui/SettingsPage';
import { SharePage } from './ui/SharePage';
import { Sidebar } from './ui/Sidebar';

function useTheme() {
  const theme = useStore((s) => s.settings?.theme ?? 'system');
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const resolved = theme === 'system' ? (mq.matches ? 'light' : 'dark') : theme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

function useBackend() {
  useEffect(() => {
    const s = useStore.getState();
    const unlisten: Promise<() => void>[] = [];
    let known = new Set<string>();

    const onDevices = (list: Device[]) => {
      const st = useStore.getState();
      const ready = list.filter((d) => d.state === 'device').map((d) => d.serial);
      const fresh = ready.filter((serial) => !known.has(serial));
      known = new Set(ready);
      st.setDevices(list);
      // A phone that just connected while the user waits on the connect page opens itself.
      if (fresh.length && (st.route.kind === 'connect' || (st.route.kind === 'device' && !list.some((d) => d.serial === (st.route as { serial: string }).serial)))) {
        st.go({ kind: 'device', serial: fresh[0] });
      }
    };

    void (async () => {
      const info = await api.appInfo();
      setBridge(info.bridgePort, info.bridgeToken);
      s.setInfo(info);
      s.setSettings(await api.settingsGet());
      const list = await api.devices();
      known = new Set(list.filter((d) => d.state === 'device').map((d) => d.serial));
      s.setDevices(list);
      if (list.length) s.go({ kind: 'device', serial: list[0].serial });
      if (info.adbError) s.toast('error', `${tNow()('err.adb')} ${info.adbError}`);
      s.setSharePhones(await api.sharePhones());
    })();

    unlisten.push(listen<Device[]>('devices', (e) => onDevices(e.payload)));
    unlisten.push(listen<Transfer>('transfer', (e) => useStore.getState().upsertTransfer(e.payload)));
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
    unlisten.push(listen<string>('adb-error', (e) => useStore.getState().toast('error', `${tNow()('err.adb')} ${e.payload}`)));

    // Files dragged in from Explorer.
    unlisten.push(
      getCurrentWebview().onDragDropEvent((e) => {
        const st = useStore.getState();
        const p = e.payload;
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
      }),
    );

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
  const mainRef = useRef<HTMLElement>(null);
  useTheme();
  useBackend();

  useEffect(() => {
    document.documentElement.lang = useStore.getState().lang;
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
      <Sidebar />
      <main className="main" ref={mainRef}>
        {kept && (
          <div className={route.kind === 'device' && route.serial === kept.serial ? '' : 'hidden'} style={{ height: '100%' }}>
            <DevicePage key={kept.serial} device={kept} />
          </div>
        )}
        {route.kind === 'device' && !current && (
          <div className="page">
            <Empty icon={<PlugsConnected size={26} />} title={t('device.gone')}>
              <button className="btn primary" style={{ marginTop: 6 }} onClick={() => go({ kind: 'connect' })}>
                {t('nav.connect')}
              </button>
            </Empty>
          </div>
        )}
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
