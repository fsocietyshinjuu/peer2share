import { ArrowLeftRight } from 'lucide-react';

export default function Logo({ size = 34, withWordmark = false }: { size?: number; withWordmark?: boolean }) {
  return (
    <span className="logo" aria-label="Peer2Share">
      <span className="logo-mark" style={{ width: size, height: size, borderRadius: Math.round(size * 0.31) }}>
        <svg viewBox="0 0 32 32" width={Math.round(size * 0.68)} height={Math.round(size * 0.68)} aria-hidden="true">
          <defs>
            <linearGradient id="logo-gradient" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#c4b5fd" />
              <stop offset="0.52" stopColor="#8b7dff" />
              <stop offset="1" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
          <circle cx="9.5" cy="16" r="5.4" fill="none" stroke="url(#logo-gradient)" strokeWidth="2.5" />
          <circle cx="22.5" cy="16" r="5.4" fill="none" stroke="url(#logo-gradient)" strokeWidth="2.5" opacity="0.78" />
          <path d="M13.2 13.3h5.6M13.2 18.7h5.6" stroke="url(#logo-gradient)" strokeWidth="2.3" strokeLinecap="round" />
        </svg>
      </span>
      {withWordmark && <span className="logo-word">Peer2Share</span>}
    </span>
  );
}

export function BrandBadge({ size = 56 }: { size?: number }) {
  return (
    <span className="brand-badge" style={{ width: size, height: size, borderRadius: size * 0.3 }} aria-hidden="true">
      <ArrowLeftRight size={Math.round(size * 0.46)} strokeWidth={2.2} />
    </span>
  );
}
