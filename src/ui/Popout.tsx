import { useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { PushPin, PushPinSlash, X } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { errorText } from '../i18n';
import { deviceName, useStore, useT } from '../store';
import { useCore, useFileDrops, useTheme } from '../App';
import { MirrorView } from './MirrorView';
import { Toasts } from './Overlays';

/** The phone screen in its own small window. */
export function Popout({ serial }: { serial: string }) {
  const t = useT();
  const devices = useStore((s) => s.devices);
  const toast = useStore((s) => s.toast);
  const [pinned, setPinned] = useState(false);
  useTheme();
  useFileDrops();
  useCore();
  const device = devices.find((d) => d.serial === serial);

  const pin = async () => {
    const next = !pinned;
    await getCurrentWindow().setAlwaysOnTop(next);
    setPinned(next);
  };

  return (
    <div className="popout">
      <div className="popout-bar">
        <strong>{device ? deviceName(device) : serial}</strong>
        <button className={`icon-btn${pinned ? ' on' : ''}`} title={pinned ? t('popout.unpin') : t('popout.pin')} onClick={() => void pin()}>
          {pinned ? <PushPinSlash size={18} /> : <PushPin size={18} />}
        </button>
        <button className="icon-btn" title={t('common.close')} onClick={() => void getCurrentWindow().close()}>
          <X size={18} />
        </button>
      </div>
      {device && (
        <MirrorView
          device={device}
          autoStart
          solo
          onDropFiles={(paths) =>
            void api.push(serial, paths, '/sdcard/Download').catch((e) => toast('error', errorText(t, e)))
          }
        />
      )}
      <Toasts />
    </div>
  );
}
