// Files dragged in from Windows Explorer arrive through Tauri (with paths),
// not as HTML drag events. Components register drop targets by id and mark
// their element with data-drop="<id>"; App routes each drop by position.

import { useEffect, useRef } from 'react';

type Handler = (paths: string[]) => void;
const handlers = new Map<string, Handler>();

export function useDropTarget(id: string, handler: Handler, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const h: Handler = (p) => ref.current(p);
    handlers.set(id, h);
    return () => {
      if (handlers.get(id) === h) handlers.delete(id);
    };
  }, [id, enabled]);
}

/** Drop target under a point in CSS pixels. */
export function dropTargetAt(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  const target = el?.closest('[data-drop]');
  const id = target?.getAttribute('data-drop') ?? null;
  return id && handlers.has(id) ? id : null;
}

export function deliverDrop(id: string, paths: string[]) {
  handlers.get(id)?.(paths);
}
