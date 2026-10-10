import type { CSSProperties, ReactNode } from 'react';

/** A phone drawn as hardware: dark bezel, glass screen, punch-hole camera. */
export function DeviceObject({
  width,
  children,
  onClick,
  title,
}: {
  width: number;
  children: ReactNode;
  onClick?: () => void;
  title?: string;
}) {
  return (
    <div
      className="device-obj"
      style={{ '--w': `${width}px` } as CSSProperties}
      onClick={onClick}
      title={title}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <span className="notch" />
      <div className="screen">{children}</div>
    </div>
  );
}

const AVATAR_COLORS = ['#ff5b1f', '#3e7bfa', '#2fb67c', '#c05bf0', '#f0a51f', '#e2456b', '#16a3b8', '#7d6bf2'];

/** Stable colour per app, so the same app always looks the same. */
export function avatarColor(key: string): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function AppAvatar({ name, pkg }: { name: string; pkg: string }) {
  const letter = [...(name.trim() || pkg)][0]?.toLocaleUpperCase('tr') ?? '?';
  const c = avatarColor(pkg);
  return (
    <div className="app-avatar" style={{ background: `linear-gradient(150deg, ${c}, color-mix(in srgb, ${c} 60%, #000))` }} aria-hidden>
      {letter}
    </div>
  );
}
