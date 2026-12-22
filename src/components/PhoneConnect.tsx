import { useEffect, useRef, useState } from 'react';
import {
  LoaderCircle,
  RotateCw,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  Unlink,
  X,
} from 'lucide-react';
import type { Device, MobileInfo } from '../types';
import DeviceGlyph from './DeviceGlyph';
import { formatRelativeTime, platformLabel } from '../lib/format';

export interface PhoneConnectProps {
  mobile: MobileInfo;
  phones: Device[];
  onForget: (device: Device) => Promise<void>;
  onRotate: () => Promise<void>;
}

export function PhoneConnect({ mobile, phones, onForget, onRotate }: PhoneConnectProps) {
  const [rotating, setRotating] = useState(false);
  const [forgettingId, setForgettingId] = useState<string | null>(null);

  const handleRotate = async () => {
    if (rotating) return;
    setRotating(true);
    try {
      await onRotate();
    } finally {
      setRotating(false);
    }
  };

  const handleForget = async (phone: Device) => {
    if (forgettingId) return;
    setForgettingId(phone.id);
    try {
      await onForget(phone);
    } finally {
      setForgettingId(null);
    }
  };

  return (
    <div className="phone-connect">
      <div className="phone-qr-card">
        <div className="phone-qr-frame">
          {mobile.qrDataUrl ? (
            <img src={mobile.qrDataUrl} alt="QR code to connect the Peer2Share phone page" width={196} height={196} />
          ) : (
            <div className="phone-qr-missing">
              <LoaderCircle size={22} className="spin" />
              <span>Generating code…</span>
            </div>
          )}
        </div>
        <div className="phone-steps">
          <span className="eyebrow">Connect in seconds</span>
          <ol>
            <li>
              <strong>Open the camera</strong> on your Android phone or iPhone.
            </li>
            <li>
              <strong>Scan this code</strong> and tap the Peer2Share link that appears.
            </li>
            <li>
              <strong>Send both ways.</strong> Files wait here until you tap Save on the phone.
            </li>
          </ol>
          {mobile.localOnly && (
            <p className="phone-warning">
              <TriangleAlert size={15} />
              <span>No Wi-Fi or LAN connection detected. Connect this computer to the same network as your phone first.</span>
            </p>
          )}
          <div className="phone-steps-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleRotate} disabled={rotating}>
              {rotating ? <LoaderCircle size={14} className="spin" /> : <RotateCw size={14} />}
              {rotating ? 'Generating…' : 'New code'}
            </button>
            <span className="phone-steps-note">Use a new code to stop old QR scans from connecting.</span>
          </div>
        </div>
      </div>

      {phones.length > 0 ? (
        <div className="phone-detected">
          <div className="phone-detected-head">
            <span>
              <Smartphone size={13} /> Phones &amp; tablets detected
            </span>
            <span className="count-badge">{phones.length}</span>
          </div>
          <div className="phone-list">
            {phones.map((phone) => (
              <article key={phone.id} className="device-card device-card--phone">
                <DeviceGlyph platform={phone.platform} tone={phone.online ? 'violet' : 'plain'} />
                <div className="device-card-info">
                  <h3>{phone.name}</h3>
                  <p>
                    {platformLabel(phone.platform)} ·{' '}
                    {phone.online ? 'Connected on your network' : `Last seen ${formatRelativeTime(phone.lastSeen)}`}
                  </p>
                </div>
                <span className={`device-status${phone.online ? ' is-online' : ''}`}>
                  <span className="device-status-dot" />
                  {phone.online ? 'Online' : 'Offline'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-danger-quiet"
                  onClick={() => handleForget(phone)}
                  disabled={forgettingId === phone.id}
                  title="Disconnect this phone"
                >
                  {forgettingId === phone.id ? <LoaderCircle size={14} className="spin" /> : <Unlink size={14} />}
                  Forget
                </button>
              </article>
            ))}
          </div>
        </div>
      ) : (
        <p className="phone-empty">
          No phones connected yet. As soon as a phone scans the code it appears here — and in your Send files destinations — automatically.
        </p>
      )}
    </div>
  );
}

export default function PhoneModal({
  onClose,
  ...connect
}: PhoneConnectProps & { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    closeRef.current?.focus();
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="phone-modal" role="dialog" aria-modal="true" aria-labelledby="phone-modal-title">
        <header className="phone-modal-head">
          <div>
            <span className="eyebrow">Phone &amp; tablet transfer</span>
            <h2 id="phone-modal-title">Send files to a phone</h2>
          </div>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <p className="phone-modal-desc">
          Scan the code with your Android or iPhone camera while both devices are on the same Wi-Fi. No app or account needed.
        </p>
        <PhoneConnect {...connect} />
        <div className="phone-modal-foot">
          <ShieldCheck size={15} />
          <span>The page opens directly from this computer. Forget a phone at any time to cut off its access.</span>
        </div>
      </section>
    </div>
  );
}