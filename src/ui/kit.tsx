import { useEffect, useRef, useState, type ReactNode } from 'react';
import { renderSVG } from 'uqr';
import { useT } from '../store';

export function Logo({ size = 30, className = 'brand-mark' }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 1024 1024" aria-hidden>
      <rect width="1024" height="1024" rx="232" fill="#1A1512" />
      <path d="M206 648 C 330 318, 694 318, 818 648" fill="none" stroke="#FF5B1F" strokeWidth="86" strokeLinecap="round" />
      <path d="M372 482 V626 M512 412 V626 M652 482 V626" stroke="#FF5B1F" strokeWidth="38" strokeLinecap="round" />
      <rect x="150" y="618" width="724" height="76" rx="38" fill="#F6EFE6" />
    </svg>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`toggle${on ? ' on' : ''}`}
      onClick={() => onChange(!on)}
    />
  );
}

export function Qr({ text }: { text: string }) {
  const svg = renderSVG(text, { ecc: 'M', border: 0 });
  return <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <strong>{title}</strong>
      {children && <div style={{ maxWidth: 360 }}>{children}</div>}
    </div>
  );
}

export function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal>
        {children}
      </div>
    </div>
  );
}

export function Confirm({
  title,
  body,
  confirm,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  body?: string;
  confirm: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Modal onClose={onClose}>
      <h3>{title}</h3>
      {body && <p>{body}</p>}
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          className={`btn ${danger ? 'danger solid' : 'primary'}`}
          autoFocus
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {confirm}
        </button>
      </div>
    </Modal>
  );
}

export function Prompt({
  title,
  label,
  initial,
  confirm,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial: string;
  confirm: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // Select the name without its extension, like Explorer does.
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const ok = value.trim() && !/[/\\]/.test(value);
  return (
    <Modal onClose={onClose}>
      <h3>{title}</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          onSubmit(value.trim());
          onClose();
        }}
      >
        <label className="field-label">{label}</label>
        <input ref={ref} className="input" value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} />
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={!ok}>
            {confirm}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Seconds as m:ss */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function useInterval(fn: () => void, ms: number | null) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const id = setInterval(() => saved.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}
