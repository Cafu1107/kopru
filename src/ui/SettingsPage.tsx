import { useState } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ArrowClockwise, FolderOpen, GithubLogo } from '@phosphor-icons/react';
import { api, type Quality, type Settings } from '../lib/api';
import { dateTime } from '../lib/format';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Toggle } from './kit';

export function SettingsPage() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const info = useStore((s) => s.info);
  const setInfo = useStore((s) => s.setInfo);
  const toast = useStore((s) => s.toast);
  const [restarting, setRestarting] = useState(false);
  const [port, setPort] = useState(String(settings?.sharePort ?? 47900));

  if (!settings) return null;

  const save = async (patch: Partial<Settings>) => {
    try {
      setSettings(await api.settingsSet({ ...settings, ...patch }));
      setInfo(await api.appInfo());
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const pickDir = async () => {
    const d = await openDialog({ directory: true, multiple: false, defaultPath: info?.saveDir });
    if (d && !Array.isArray(d)) await save({ saveDir: d });
  };

  const qualities: Quality[] = ['auto', 'fast', 'balanced', 'sharp'];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{t('set.title')}</h1>
        </div>
      </div>
      <div className="settings">
        <section className="glass set-group">
          <h2>{t('set.general')}</h2>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.language')}</div>
            </div>
            <div className="seg">
              <button className={lang === 'tr' ? 'active' : ''} onClick={() => void save({ lang: 'tr' })}>
                Türkçe
              </button>
              <button className={lang === 'en' ? 'active' : ''} onClick={() => void save({ lang: 'en' })}>
                English
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.theme')}</div>
            </div>
            <div className="seg">
              {(['system', 'dark', 'light'] as const).map((th) => (
                <button key={th} className={settings.theme === th ? 'active' : ''} onClick={() => void save({ theme: th })}>
                  {t(`set.theme.${th}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.saveDir')}</div>
              <div className="set-hint">{t('set.saveDirHint')}</div>
              <div className="mono selectable" style={{ fontSize: 12, marginTop: 6, color: 'var(--text-2)', overflowWrap: 'anywhere' }}>
                {info?.saveDir}
              </div>
            </div>
            <div className="row">
              <button className="btn sm ghost" onClick={() => info && void api.openPath(info.saveDir).catch(() => {})}>
                <FolderOpen size={16} />
                {t('set.open')}
              </button>
              {settings.saveDir && (
                <button className="btn sm ghost" onClick={() => void save({ saveDir: '' })}>
                  {t('set.default')}
                </button>
              )}
              <button className="btn sm" onClick={pickDir}>
                {t('set.change')}
              </button>
            </div>
          </div>
        </section>

        <section className="glass set-group">
          <h2>{t('set.mirror')}</h2>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.quality')}</div>
              <div className="set-hint">{t('set.qualityHint')}</div>
            </div>
            <div className="seg">
              {qualities.map((q) => (
                <button key={q} className={settings.quality === q ? 'active' : ''} onClick={() => void save({ quality: q })}>
                  {t(`set.q.${q}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.audio')}</div>
              <div className="set-hint">{t('set.audioHint')}</div>
            </div>
            <Toggle on={settings.audio} onChange={(v) => void save({ audio: v })} label={t('set.audio')} />
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.stayAwake')}</div>
              <div className="set-hint">{t('set.stayAwakeHint')}</div>
            </div>
            <Toggle on={settings.stayAwake} onChange={(v) => void save({ stayAwake: v })} label={t('set.stayAwake')} />
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.notifs')}</div>
              <div className="set-hint">{t('set.notifsHint')}</div>
            </div>
            <Toggle on={settings.phoneNotifications} onChange={(v) => void save({ phoneNotifications: v })} label={t('set.notifs')} />
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.notifyWindows')}</div>
              <div className="set-hint">{t('set.notifyWindowsHint')}</div>
            </div>
            <Toggle on={settings.notifyWindows} onChange={(v) => void save({ notifyWindows: v })} label={t('set.notifyWindows')} />
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.clipboard')}</div>
              <div className="set-hint">{t('set.clipboardHint')}</div>
            </div>
            <Toggle on={settings.clipboardSync} onChange={(v) => void save({ clipboardSync: v })} label={t('set.clipboard')} />
          </div>
        </section>

        <section className="glass set-group">
          <h2>{t('set.share')}</h2>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.port')}</div>
              <div className="set-hint">{t('set.portHint')}</div>
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const n = Number(port);
                if (Number.isInteger(n) && n >= 1024 && n <= 65535) void save({ sharePort: n }).then(() => toast('ok', t('set.saved')));
              }}
            >
              <input className="input mono" style={{ width: 96 }} value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} />
              <button className="btn sm" type="submit" disabled={Number(port) === settings.sharePort}>
                {t('common.save')}
              </button>
            </form>
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.autoAccept')}</div>
              <div className="set-hint">{t('set.autoAcceptHint')}</div>
            </div>
            <Toggle on={settings.shareAutoAccept} onChange={(v) => void save({ shareAutoAccept: v })} label={t('set.autoAccept')} />
          </div>
          <div className="set-row" style={{ alignItems: 'flex-start' }}>
            <div className="set-text">
              <div className="set-title">{t('set.knownPhones')}</div>
              {settings.phones.length === 0 && <div className="set-hint">{t('set.noKnown')}</div>}
              <div className="list" style={{ marginTop: 8 }}>
                {settings.phones.map((p) => (
                  <div key={p.id} className="list-row" style={{ padding: '6px 8px' }}>
                    <div className="list-main">
                      <div className="list-title">{p.name}</div>
                      <div className="list-sub">{dateTime(p.added / 1000, lang)}</div>
                    </div>
                    <button
                      className="btn sm ghost"
                      onClick={async () => {
                        await api.shareForget(p.id);
                        setSettings(await api.settingsGet());
                      }}
                    >
                      {t('set.forget')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="glass set-group">
          <h2>{t('set.about')}</h2>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">Köprü</div>
              <div className="set-hint">{t('set.version', { v: info?.version ?? '' })}</div>
            </div>
            <button className="btn sm ghost" onClick={() => void openUrl('https://github.com/cankaragoz11/kopru')}>
              <GithubLogo size={16} />
              {t('set.github')}
            </button>
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-title">{t('set.restartAdb')}</div>
              <div className="set-hint">{t('set.restartAdbHint')}</div>
            </div>
            <button
              className="btn sm"
              disabled={restarting}
              onClick={async () => {
                setRestarting(true);
                try {
                  await api.adbRestart();
                } catch (e) {
                  toast('error', errorText(t, e));
                } finally {
                  setRestarting(false);
                }
              }}
            >
              {restarting ? <div className="spinner" style={{ width: 14, height: 14 }} /> : <ArrowClockwise size={16} />}
              {t('set.restartAdb')}
            </button>
          </div>
          <div className="set-row">
            <div className="set-text">
              <div className="set-hint">{t('set.licenses')}</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
