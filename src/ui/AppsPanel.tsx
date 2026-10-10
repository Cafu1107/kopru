import { useCallback, useEffect, useMemo, useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { AppWindow, ArrowClockwise, DownloadSimple, MagnifyingGlass, Play, Prohibit, Trash, UploadSimple } from '@phosphor-icons/react';
import { api, type AppItem, type Device } from '../lib/api';
import { bytes, dateTime } from '../lib/format';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Confirm, Empty } from './kit';
import { AppAvatar } from './Phone';

type Filter = 'user' | 'system' | 'all';

export function AppsPanel({ device }: { device: Device }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const toast = useStore((s) => s.toast);
  const setAppNames = useStore((s) => s.setAppNames);
  const transfers = useStore((s) => s.transfers);
  const [apps, setApps] = useState<AppItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('user');
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState<AppItem | null>(null);
  const [installing, setInstalling] = useState<number[]>([]);
  const serial = device.serial;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await api.appsList(serial);
      setApps(list);
      setAppNames(serial, Object.fromEntries(list.map((a) => [a.package, a.name])));
      if (!list.some((a) => !a.system)) setFilter('all');
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setLoading(false);
    }
  }, [serial, t, setAppNames]);

  useEffect(() => {
    if (device.state === 'device' && apps === null && !loading) void load();
  }, [device.state, apps, loading, load]);

  // Reload after an APK install finishes.
  useEffect(() => {
    const finished = installing.filter((id) => transfers[id] && transfers[id].state !== 'running');
    if (finished.length) {
      setInstalling((ids) => ids.filter((id) => !finished.includes(id)));
      void load();
    }
  }, [transfers, installing, load]);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(lang);
    return (apps ?? []).filter(
      (a) =>
        (filter === 'all' || (filter === 'user') === !a.system) &&
        (!q || a.name.toLocaleLowerCase(lang).includes(q) || a.package.includes(q)),
    );
  }, [apps, filter, query, lang]);

  const act = async (a: AppItem, action: 'launch' | 'stop' | 'uninstall') => {
    try {
      await api.appAction(serial, a.package, action);
      if (action === 'launch') toast('ok', t('apps.opened', { name: a.name }));
      if (action === 'stop') toast('ok', t('apps.stopped', { name: a.name }));
      if (action === 'uninstall') {
        toast('ok', t('apps.uninstalled', { name: a.name }));
        setApps((list) => list?.filter((x) => x.package !== a.package) ?? null);
      }
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const install = async () => {
    const p = await openDialog({ multiple: true, filters: [{ name: 'APK', extensions: ['apk'] }] });
    if (!p) return;
    for (const path of Array.isArray(p) ? p : [p]) {
      try {
        const id = await api.installApk(serial, path);
        setInstalling((ids) => [...ids, id]);
      } catch (e) {
        toast('error', errorText(t, e));
      }
    }
  };

  return (
    <div className="apps">
      <div className="gallery-bar">
        <div className="seg">
          {(['user', 'system', 'all'] as const).map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
              {f === 'user' ? t('apps.user') : f === 'system' ? t('apps.system') : t('apps.all')}
            </button>
          ))}
        </div>
        <div style={{ position: 'relative', flex: '1 1 180px', maxWidth: 280 }}>
          <MagnifyingGlass size={16} className="faint" style={{ position: 'absolute', left: 12, top: 12 }} />
          <input className="input" style={{ paddingLeft: 36, height: 40 }} placeholder={t('apps.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <span className="spacer" />
        {apps && <span className="faint num" style={{ fontSize: 12.5 }}>{t('apps.count', { n: shown.length })}</span>}
        <button className="icon-btn" title={t('files.refresh')} onClick={() => void load()} disabled={loading}>
          <ArrowClockwise size={18} />
        </button>
        <button className="btn sm primary" onClick={() => void install()}>
          <UploadSimple size={16} weight="bold" />
          {t('apps.install')}
        </button>
      </div>
      <div className="apps-list">
        {loading && !apps && (
          <div style={{ display: 'grid', gap: 8, padding: 8 }}>
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className="skeleton" style={{ height: 50 }} />
            ))}
          </div>
        )}
        {error && <Empty icon={<AppWindow size={26} />} title={t('err.generic')}>{error}</Empty>}
        {apps && !shown.length && !loading && <Empty icon={<AppWindow size={26} />} title={t('apps.empty')} />}
        {shown.map((a) => (
          <div key={a.package} className="app-row">
            <AppAvatar name={a.name} pkg={a.package} />
            <div style={{ minWidth: 0 }}>
              <div className="app-name">{a.name}</div>
              <div className="app-sub">
                {a.package}
                {a.size > 0 && ` · ${bytes(a.size, lang)}`}
                {a.updated > 0 && ` · ${t('apps.updated', { date: dateTime(a.updated, lang) })}`}
              </div>
            </div>
            {a.system && <span className="tag">{t('apps.system')}</span>}
            <div className="acts">
              <button className="icon-btn" title={t('apps.open')} disabled={!a.launchable} onClick={() => void act(a, 'launch')}>
                <Play size={17} weight="fill" />
              </button>
              <button className="icon-btn" title={t('apps.stop')} onClick={() => void act(a, 'stop')}>
                <Prohibit size={17} />
              </button>
              <button
                className="icon-btn"
                title={t('apps.backup')}
                onClick={() => void api.appBackup(serial, a.package, a.name).catch((e) => toast('error', errorText(t, e)))}
              >
                <DownloadSimple size={17} />
              </button>
              {!a.system && (
                <button className="icon-btn" title={t('apps.uninstall')} onClick={() => setConfirm(a)}>
                  <Trash size={17} color="var(--bad)" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {confirm && (
        <Confirm
          title={t('apps.uninstallConfirm', { name: confirm.name })}
          body={t('apps.uninstallBody')}
          confirm={t('apps.uninstall')}
          danger
          onConfirm={() => void act(confirm, 'uninstall')}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
