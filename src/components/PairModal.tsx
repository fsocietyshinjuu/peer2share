import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Check, LoaderCircle, ShieldCheck, X } from 'lucide-react';
import type { PendingPair } from '../types';
import DeviceGlyph from './DeviceGlyph';
import { platformLabel } from '../lib/format';

interface PairModalProps {
  request: PendingPair;
  waitingCount: number;
  localPlatform?: string;
  onRespond: (accept: boolean) => Promise<void>;
}

export default function PairModal({ request, waitingCount, localPlatform = 'unknown', onRespond }: PairModalProps) {
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setBusy(null);
    const timer = window.setTimeout(() => acceptRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [request.requestId]);

  const respond = async (accept: boolean) => {
    if (busy) return;
    setBusy(accept ? 'accept' : 'decline');
    try {
      await onRespond(accept);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="pair-modal" role="dialog" aria-modal="true" aria-labelledby="pair-modal-title" aria-describedby="pair-modal-desc">
        <div className="pair-visual" aria-hidden="true">
          <span className="pair-ring pair-ring--outer" />
          <span className="pair-ring pair-ring--inner" />
          <span className="pair-device pair-device--local">
            <DeviceGlyph platform={localPlatform} size="md" tone="violet" />
          </span>
          <span className="pair-link">
            <ArrowLeftRight size={16} />
          </span>
          <span className="pair-device pair-device--remote">
            <DeviceGlyph platform={request.device.platform} size="md" tone="cyan" />
          </span>
        </div>

        <span className="eyebrow">Pairing request</span>
        <h2 id="pair-modal-title">
          Pair with <span>{request.device.name}</span>?
        </h2>
        <p id="pair-modal-desc" className="pair-desc">
          {request.device.name} wants to pair with this computer. Once paired, you can send files to each other with one click.
        </p>

        <div className="pair-details">
          <span className="pair-detail-chip">
            <DeviceGlyph platform={request.device.platform} size="sm" tone="plain" />
            {platformLabel(request.device.platform)}
          </span>
          <span className="pair-address">
            {request.device.host}:{request.device.port}
          </span>
        </div>

        <div className="pair-safety">
          <ShieldCheck size={17} />
          <span>Only accept if you recognise this computer and expect this request.</span>
        </div>

        <div className="pair-actions">
          <button type="button" className="btn btn-secondary btn-lg" onClick={() => respond(false)} disabled={busy !== null}>
            {busy === 'decline' ? <LoaderCircle size={17} className="spin" /> : <X size={17} />}
            Decline
          </button>
          <button ref={acceptRef} type="button" className="btn btn-primary btn-lg" onClick={() => respond(true)} disabled={busy !== null}>
            {busy === 'accept' ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}
            Accept &amp; pair
          </button>
        </div>

        {waitingCount > 0 && (
          <p className="pair-more">
            {waitingCount === 1 ? '1 more request is waiting.' : `${waitingCount} more requests are waiting.`}
          </p>
        )}
      </section>
    </div>
  );
}
