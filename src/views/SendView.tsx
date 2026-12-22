import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FolderPlus,
  LoaderCircle,
  Monitor,
  MoveRight,
  Network,
  Send,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import type { Device, TransferMode, ViewId } from '../types';
import type { PickedFile as PickedFileType } from '../components/FilePicker';
import FilePicker from '../components/FilePicker';
import DeviceGlyph from '../components/DeviceGlyph';
import { formatBytes, platformLabel, pluralize } from '../lib/format';

interface SendViewProps {
  devices: Device[];
  items: PickedFileType[];
  onBrowse: (kind: 'files' | 'folders') => void;
  onAddPaths: (paths: string[]) => Promise<void>;
  onRemove: (path: string) => void;
  onClear: () => void;
  onSend: (payload: { deviceId: string; mode: TransferMode; paths: string[] }) => Promise<boolean>;
  onNavigate: (view: ViewId) => void;
  onError: (message: string) => void;
}

export default function SendView({
  devices,
  items,
  onBrowse,
  onAddPaths,
  onRemove,
  onClear,
  onSend,
  onNavigate,
  onError,
}: SendViewProps) {
  const [mode, setMode] = useState<TransferMode>('copy');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [pickerBusy, setPickerBusy] = useState(false);

  const paired = useMemo(() => devices.filter((device) => device.paired), [devices]);
  const onlinePaired = useMemo(() => paired.filter((device) => device.online), [paired]);
  const nearbyUnpaired = useMemo(() => devices.filter((device) => !device.paired && device.online), [devices]);

  useEffect(() => {
    if (selectedId && onlinePaired.some((device) => device.id === selectedId)) return;
    setSelectedId(onlinePaired[0]?.id ?? null);
  }, [onlinePaired, selectedId]);

  const selected = onlinePaired.find((device) => device.id === selectedId) || null;

  const totalBytes = items.reduce((total, item) => total + (item.size ?? 0), 0);
  const knownSizes = items.every((item) => item.size !== null);
  const canSend = Boolean(selected && items.length > 0 && !sending && !pickerBusy);

  const addPaths = async (paths: string[]) => {
    setPickerBusy(true);
    try {
      await onAddPaths(paths);
    } finally {
      setPickerBusy(false);
    }
  };

  const handleSend = async () => {
    if (!selected || items.length === 0 || sending) return;
    setSending(true);
    try {
      await onSend({ deviceId: selected.id, mode, paths: items.map((item) => item.path) });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="view view--send">
      <header className="view-header">
        <div>
          <span className="eyebrow">Direct transfer</span>
          <h1>Send files</h1>
          <p>Copy or move files straight to another computer on your network. No cloud, no upload limits.</p>
        </div>
      </header>

      <FilePicker
        items={items}
        onAddPaths={addPaths}
        onBrowseFiles={() => onBrowse('files')}
        onBrowseFolders={() => onBrowse('folders')}
        onRemove={onRemove}
        onClear={onClear}
        onError={onError}
        busy={pickerBusy}
        title="Drop files or folders here"
        hint="Send any file or folder, no matter the size. Nothing is uploaded to the cloud."
      />

      <div className="send-config-grid">
        <section className="panel destination-panel" aria-labelledby="destination-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Destination</span>
              <h2 id="destination-heading">Send to</h2>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate('devices')}>
              Manage devices <ArrowRight size={14} />
            </button>
          </div>

          {paired.length === 0 ? (
            <div className="send-hint">
              <span className="send-hint-icon" aria-hidden="true">
                <Network size={18} />
              </span>
              <div>
                <strong>No computers paired yet</strong>
                <span>Open Peer2Share on the other computer, then pair the two from Devices.</span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('devices')}>
                Pair
              </button>
            </div>
          ) : onlinePaired.length === 0 ? (
            <div className="send-hint send-hint--amber">
              <span className="send-hint-icon" aria-hidden="true">
                <WifiOff size={18} />
              </span>
              <div>
                <strong>No paired computer is online</strong>
                <span>
                  {nearbyUnpaired.length > 0
                    ? `${pluralize(nearbyUnpaired.length, 'nearby computer is', 'nearby computers are')} visible but not paired yet.`
                    : 'Make sure Peer2Share is open on the other computer and both are on the same network.'}
                </span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('devices')}>
                {nearbyUnpaired.length > 0 ? 'Pair' : 'Devices'}
              </button>
            </div>
          ) : (
            <div className="device-options" role="radiogroup" aria-label="Destination computer">
              {paired.map((device) => {
                const active = device.id === selectedId && device.online;
                return (
                  <button
                    key={device.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!device.online}
                    className={`device-option${active ? ' is-selected' : ''}${!device.online ? ' is-offline' : ''}`}
                    onClick={() => setSelectedId(device.id)}
                  >
                    <DeviceGlyph platform={device.platform} tone={active ? 'violet' : 'plain'} />
                    <span className="device-option-text">
                      <span className="device-option-name">{device.name}</span>
                      <span className="device-option-meta">
                        {platformLabel(device.platform)} · {device.host}
                      </span>
                    </span>
                    <span className={`device-status${device.online ? ' is-online' : ''}`}>
                      <span className="device-status-dot" />
                      {device.online ? 'Online' : 'Offline'}
                    </span>
                    <span className={`radio-mark${active ? ' is-checked' : ''}`} aria-hidden="true">
                      {active && <Check size={14} strokeWidth={2.6} />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel mode-panel" aria-labelledby="mode-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">After transfer</span>
              <h2 id="mode-heading">Choose an action</h2>
            </div>
          </div>
          <div className="mode-options" role="radiogroup" aria-label="Transfer action">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'copy'}
              className={`mode-option${mode === 'copy' ? ' is-selected' : ''}`}
              onClick={() => setMode('copy')}
            >
              <span className="mode-icon mode-icon--copy" aria-hidden="true">
                <Copy size={19} />
              </span>
              <span className="mode-text">
                <span className="mode-name">Copy</span>
                <span className="mode-desc">Keep the originals on this computer.</span>
              </span>
              <span className={`radio-mark${mode === 'copy' ? ' is-checked' : ''}`} aria-hidden="true">
                {mode === 'copy' && <Check size={14} strokeWidth={2.6} />}
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'move'}
              className={`mode-option${mode === 'move' ? ' is-selected' : ''}`}
              onClick={() => setMode('move')}
            >
              <span className="mode-icon mode-icon--move" aria-hidden="true">
                <MoveRight size={19} />
              </span>
              <span className="mode-text">
                <span className="mode-name">Move</span>
                <span className="mode-desc">Delete originals after verified delivery.</span>
              </span>
              <span className={`radio-mark${mode === 'move' ? ' is-checked' : ''}`} aria-hidden="true">
                {mode === 'move' && <Check size={14} strokeWidth={2.6} />}
              </span>
            </button>
          </div>
          {mode === 'move' && (
            <p className="mode-note mode-note--move">
              <ShieldCheck size={15} />
              Originals are only removed after every file passes its SHA-256 integrity check.
            </p>
          )}
          {items.length > 0 && paired.length > 0 && (
            <div className="receiver-note">
              <FolderPlus size={15} />
              <span>The other computer chooses its own receive folder in its settings.</span>
            </div>
          )}
        </section>
      </div>

      <div className="send-bar">
        <div className="send-summary">
          {items.length > 0 ? (
            <>
              <span className="send-summary-icon" aria-hidden="true">
                <CheckCircle2 size={18} />
              </span>
              <div>
                <strong>
                  {pluralize(items.length, 'item')}
                  {knownSizes && totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ''}
                </strong>
                <span>
                  {selected
                    ? `${mode === 'move' ? 'Move' : 'Copy'} to ${selected.name}`
                    : 'Choose an online computer to continue'}
                </span>
              </div>
            </>
          ) : (
            <>
              <span className="send-summary-icon send-summary-icon--muted" aria-hidden="true">
                <Monitor size={18} />
              </span>
              <div>
                <strong>Nothing selected yet</strong>
                <span>Add files or folders above to start a transfer.</span>
              </div>
            </>
          )}
        </div>
        <button type="button" className="btn btn-primary btn-lg send-button" disabled={!canSend} onClick={handleSend}>
          {sending ? <LoaderCircle size={18} className="spin" /> : <Send size={17} />}
          {sending ? 'Starting transfer…' : selected ? `Send to ${selected.name}` : 'Send files'}
        </button>
      </div>
    </div>
  );
}
