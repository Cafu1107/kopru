// Drag phone files out of Köprü onto the desktop or into Explorer: once the
// pointer moves, the files are copied to a temporary folder and a native
// drag starts with those paths (tauri-plugin-drag).

import { startDrag } from '@crabnebula/tauri-plugin-drag';
import { api } from './api';
import { errorText } from '../i18n';
import { tNow, useStore } from '../store';

const MAX_DRAG_BYTES = 400 * 1024 * 1024;
const THRESHOLD = 8;

export interface DragSource {
  paths: string[];
  /** Known total size (folders count as 0). */
  size: number;
}

export function beginDragOut(e: React.PointerEvent, serial: string, source: () => DragSource) {
  if (e.button !== 0 || e.pointerType !== 'mouse') return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let released = false;

  const cleanup = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  const up = () => {
    released = true;
    cleanup();
  };
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < THRESHOLD) return;
    cleanup();
    window.addEventListener('pointerup', () => (released = true), { once: true });
    const { paths, size } = source();
    if (!paths.length) return;
    const st = useStore.getState();
    if (size > MAX_DRAG_BYTES) {
      st.toast('info', tNow()('drag.tooBig'));
      return;
    }
    st.setSelfDrag(true);
    document.body.style.cursor = 'progress';
    api
      .dragPrepare(serial, paths)
      .then(async ({ files, icon }) => {
        document.body.style.cursor = '';
        if (released) {
          // The button came up while the files were copied: nothing to drag.
          st.toast('info', tNow()('drag.preparing'));
          return;
        }
        await startDrag({ item: files, icon });
      })
      .catch((err) => st.toast('error', errorText(tNow(), err)))
      .finally(() => {
        document.body.style.cursor = '';
        // Let Tauri's drop events for this drag pass before listening again.
        setTimeout(() => useStore.getState().setSelfDrag(false), 300);
      });
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
