import { useState } from 'react';
import { ArrowSquareOut, ClipboardText, Copy, PaperPlaneTilt, ShareNetwork, TextAa } from '@phosphor-icons/react';
import { api, type Device } from '../lib/api';
import { isUrl } from '../lib/format';
import { errorText } from '../i18n';
import { useStore, useT } from '../store';
import { Toggle } from './kit';

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function TextPanel({ device }: { device: Device }) {
  const t = useT();
  const toast = useStore((s) => s.toast);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const clips = useStore((s) => s.phoneClips);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (mode: 'paste' | 'clipboard' | 'share' | 'open') => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api.sendText(device.serial, text, mode);
      toast('ok', t('text.sent'));
    } catch (e) {
      toast('error', errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const setClip = async (on: boolean) => {
    if (!settings) return;
    try {
      setSettings(await api.settingsSet({ ...settings, clipboardSync: on }));
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const link = isUrl(text);

  return (
    <div className="textpanel">
      <section className="card card-pad" style={{ display: 'grid', gap: 12 }}>
        <div className="row">
          <TextAa size={18} color="var(--accent)" />
          <h2>{t('text.title')}</h2>
        </div>
        <textarea
          className="textarea"
          placeholder={t('text.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void send('paste');
            }
          }}
        />
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn primary" disabled={!text.trim() || busy} onClick={() => void send('paste')} title={t('text.pasteHint')}>
            <PaperPlaneTilt size={16} weight="bold" />
            {t('text.paste')}
          </button>
          <button className="btn" disabled={!text.trim() || busy} onClick={() => void send('clipboard')}>
            <ClipboardText size={16} />
            {t('text.clipboard')}
          </button>
          {link ? (
            <button className="btn" disabled={busy} onClick={() => void send('open')}>
              <ArrowSquareOut size={16} />
              {t('text.open')}
            </button>
          ) : (
            <button className="btn ghost" disabled={!text.trim() || busy} onClick={() => void send('share')}>
              <ShareNetwork size={16} />
              {t('text.share')}
            </button>
          )}
        </div>
        <span className="faint" style={{ fontSize: 12.5 }}>
          {t('text.pasteHint')} Ctrl+Enter
        </span>
      </section>

      <section className="card card-pad" style={{ display: 'grid', gap: 12 }}>
        <div className="row">
          <ClipboardText size={18} color="var(--accent)" />
          <h2 style={{ flex: 1 }}>{t('clip.title')}</h2>
          {settings && <Toggle on={settings.clipboardSync} onChange={(v) => void setClip(v)} label={t('clip.title')} />}
        </div>
        <span className="muted" style={{ fontSize: 13 }}>
          {settings?.clipboardSync ? t('clip.on') : t('clip.off')}
        </span>
      </section>

      <section style={{ display: 'grid', gap: 8 }}>
        <div className="section-title" style={{ padding: '0 2px' }}>
          {t('clip.history')}
        </div>
        {clips.length === 0 && <div className="faint" style={{ fontSize: 13, padding: '0 2px' }}>{t('clip.empty')}</div>}
        {clips.map((c) => (
          <div key={c.at + c.text} className="clip-item">
            <div className="clip-text">{c.text}</div>
            <button
              className="icon-btn"
              title={t('common.copy')}
              onClick={async () => {
                if (await copyText(c.text)) toast('ok', t('common.copied'));
              }}
            >
              <Copy size={16} />
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
