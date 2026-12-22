import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Link2,
  LoaderCircle,
  QrCode,
  Send,
  ShieldCheck,
  Square,
  TriangleAlert,
} from 'lucide-react';
import type { NetworkState, ShareDto } from '../types';
import type { PickedFile } from '../components/FilePicker';
import FilePicker from '../components/FilePicker';
import EmptyState from '../components/EmptyState';
import { expiresLabel, formatBytes, pluralize } from '../lib/format';

interface ShareViewProps {
  shares: ShareDto[];
  network: NetworkState;
  items: PickedFile[];
  onBrowse: (kind: 'files' | 'folders') => void;
  onAddPaths: (paths: string[]) => Promise<void>;
  onRemove: (path: string) => void;
  onClear: () => void;
  onCreate: (expiresInMinutes: number) => Promise<boolean>;
  onStop: (id: string) => Promise<void>;
  onError: (message: string) => void;
}

const EXPIRY_OPTIONS = [
  { label: '15 min', value: 15 },
  { label: '1 hour', value: 60 },
  { label: '24 hours', value: 1440 },
];

const STEPS = [
  { icon: Link2, title: 'Create a link', text: 'Pick files or folders and choose how long the link should stay active.' },
  { icon: Send, title: 'Pass it along', text: 'Copy the link or show the QR code to someone on the same network.' },
  { icon: Download, title: 'They download', text: 'They open it in any browser. No app, account, or cloud upload needed.' },
];

export default function ShareView({
  shares,
  network,
  items,
  onBrowse,
  onAddPaths,
  onRemove,
  onClear,
  onCreate,
  onStop,
  onError,
}: ShareViewProps) {
  const [expires, setExpires] = useState(60);
  const [creating, setCreating] = useState(false);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [openQr, setOpenQr] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => {
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
  }, []);

  const addPaths = async (paths: string[]) => {
    setPickerBusy(true);
    try {
      await onAddPaths(paths);
    } finally {
      setPickerBusy(false);
    }
  };

  const handleCreate = async () => {
    if (items.length === 0 || creating) return;
    setCreating(true);
    try {
      await onCreate(expires);
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = (share: ShareDto) => {
    try {
      window.peer2share.copyText(share.url);
      setCopiedId(share.id);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedId(null), 2200);
    } catch {
      onError('Could not copy the link. Select it and copy manually.');
    }
  };

  const handleOpen = (url: string) => {
    window.peer2share.openExternal(url).catch((error) => onError(error instanceof Error ? error.message : 'Could not open the link.'));
  };

  const handleStop = async (id: string) => {
    setStoppingId(id);
    try {
      await onStop(id);
    } finally {
      setStoppingId(null);
    }
  };

  const localOnly = network.primaryIP === '127.0.0.1';

  return (
    <div className="view view--share">
      <header className="view-header">
        <div>
          <span className="eyebrow">Share a link</span>
          <h1>Share files</h1>
          <p>Turn files or folders into a private link on your network. Anyone with the link can download in their browser — phone, tablet, or computer.</p>
        </div>
      </header>

      <div className="share-create-grid">
        <FilePicker
          items={items}
          onAddPaths={addPaths}
          onBrowseFiles={() => onBrowse('files')}
          onBrowseFolders={() => onBrowse('folders')}
          onRemove={onRemove}
          onClear={onClear}
          onError={onError}
          busy={pickerBusy}
          dense
          title="Choose what to share"
          hint="Drop files or folders here. They stay on this computer and are streamed only when someone downloads them."
        />

        <section className="panel share-settings" aria-labelledby="share-settings-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Link settings</span>
              <h2 id="share-settings-heading">How long should it work?</h2>
            </div>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Link expiry">
            {EXPIRY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={expires === option.value}
                className={`segment${expires === option.value ? ' is-selected' : ''}`}
                onClick={() => setExpires(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <ul className="share-perks">
            <li>
              <ShieldCheck size={15} /> Direct download from this computer
            </li>
            <li>
              <Clock size={15} /> Link stops working automatically when it expires
            </li>
            <li>
              <Link2 size={15} /> Works in any browser, including phones — no app needed
            </li>
          </ul>
          {localOnly && (
            <p className="inline-warning">
              <TriangleAlert size={15} /> No network connection detected. Links will only work on this computer until you&apos;re online.
            </p>
          )}
          <button type="button" className="btn btn-primary btn-block" onClick={handleCreate} disabled={items.length === 0 || creating || pickerBusy}>
            {creating ? <LoaderCircle size={17} className="spin" /> : <Link2 size={17} />}
            {creating ? 'Creating link…' : items.length > 0 ? `Create link for ${pluralize(items.length, 'item')}` : 'Create share link'}
          </button>
          <p className="share-footnote">Links stay active while Peer2Share is open. Stop a link at any time.</p>
        </section>
      </div>

      <section className="section-block" aria-labelledby="active-links-heading">
        <div className="section-head">
          <h2 id="active-links-heading">
            Active links
            {shares.length > 0 && <span className="count-badge">{shares.length}</span>}
          </h2>
        </div>

        {shares.length === 0 ? (
          <div className="how-it-works">
            {STEPS.map((step, index) => (
              <div key={step.title} className="how-step">
                <span className="how-number">{index + 1}</span>
                <span className="how-icon" aria-hidden="true">
                  <step.icon size={19} />
                </span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="share-list">
            {shares.map((share) => {
              const qrVisible = Boolean(openQr[share.id]);
              const copied = copiedId === share.id;
              const expired = Date.parse(share.expiresAt) <= now;
              return (
                <article key={share.id} className="share-card">
                  <div className="share-card-head">
                    <span className="share-card-icon" aria-hidden="true">
                      <Link2 size={19} />
                    </span>
                    <div className="share-card-title">
                      <h3 title={share.name}>{share.name}</h3>
                      <div className="share-card-meta">
                        <span>{pluralize(share.fileCount, 'file')}</span>
                        <span className="dot-sep">·</span>
                        <span>{formatBytes(share.totalBytes)}</span>
                        <span className="dot-sep">·</span>
                        <span className={expired ? 'expiry expiry--soon' : 'expiry'}>
                          <Clock size={13} /> {expiresLabel(share.expiresAt, now)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-danger-quiet"
                      onClick={() => handleStop(share.id)}
                      disabled={stoppingId === share.id}
                    >
                      {stoppingId === share.id ? <LoaderCircle size={14} className="spin" /> : <Square size={13} />}
                      Stop
                    </button>
                  </div>

                  <div className="share-link-row">
                    <code className="share-url" title={share.url}>{share.url}</code>
                    <button type="button" className={`btn btn-sm ${copied ? 'btn-success' : 'btn-secondary'}`} onClick={() => handleCopy(share)}>
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                      {copied ? 'Copied' : 'Copy link'}
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => handleOpen(share.url)}>
                      <ExternalLink size={15} /> Open
                    </button>
                  </div>

                  <div className="share-card-foot">
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => setOpenQr((current) => ({ ...current, [share.id]: !current[share.id] }))}
                      aria-expanded={qrVisible}
                    >
                      <QrCode size={15} /> {qrVisible ? 'Hide QR code' : 'Show QR code'}
                    </button>
                    <span className="share-card-note">Anyone on your network with this link can download.</span>
                  </div>

                  {qrVisible && (
                    <div className="share-qr">
                      {share.qrDataUrl ? (
                        <img src={share.qrDataUrl} alt={`QR code for ${share.name}`} width={132} height={132} />
                      ) : (
                        <div className="share-qr-missing">QR unavailable</div>
                      )}
                      <div>
                        <strong>Scan to open on another device</strong>
                        <p>Both devices need to be on the same network. The link stays active while Peer2Share is open, or until you stop it.</p>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {shares.length > 0 && (
        <div className="share-tip">
          <EmptyState
            icon={ShieldCheck}
            title="Keep the link between people you trust"
            description="Anyone who can reach this computer on your network and has the link can download the shared items until the link expires or you stop it."
            compact
          />
        </div>
      )}
    </div>
  );
}
