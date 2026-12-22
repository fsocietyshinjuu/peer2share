import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FolderOpen,
  History,
  LoaderCircle,
  Send,
  Trash2,
  TriangleAlert,
  X,
  XCircle,
} from 'lucide-react';
import type { TransferDto } from '../types';
import EmptyState from '../components/EmptyState';
import {
  baseName,
  formatBytes,
  formatEta,
  formatFullDate,
  formatRelativeTime,
  formatSpeed,
  pluralize,
} from '../lib/format';

interface ActivityViewProps {
  active: TransferDto[];
  history: TransferDto[];
  receiveDir: string;
  onCancel: (id: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onOpenReceiveDir: () => void;
  onShowInFolder: (targetPath: string) => void;
  onGoSend: () => void;
  onError: (message: string) => void;
}

function progressPercent(transfer: TransferDto): number {
  if (transfer.status === 'completed') return 100;
  if (transfer.totalBytes > 0) return Math.min(100, Math.max(0, (transfer.transferredBytes / transfer.totalBytes) * 100));
  if (transfer.filesTotal > 0) return Math.min(100, Math.max(0, (transfer.filesDone / transfer.filesTotal) * 100));
  return 0;
}

function activeLabel(transfer: TransferDto): string {
  if (transfer.status === 'waiting') return 'Open the page on the phone and tap Save';
  if (transfer.direction === 'in') {
    if (transfer.status === 'completing') return 'Finishing up…';
    return transfer.filesDone === 0 && transfer.transferredBytes === 0 ? 'Getting ready to receive…' : 'Receiving';
  }
  switch (transfer.status) {
    case 'preparing':
      return 'Preparing transfer…';
    case 'transferring':
      return transfer.currentFile ? `Sending ${baseName(transfer.currentFile)}` : 'Sending…';
    case 'completing':
      return 'Finishing up…';
    case 'cancelling':
      return 'Cancelling…';
    default:
      return 'Sending…';
  }
}

function ActiveTransferCard({
  transfer,
  onCancel,
  onError,
}: {
  transfer: TransferDto;
  onCancel: (id: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const percent = progressPercent(transfer);
  const isOutgoing = transfer.direction === 'out';
  const waiting = transfer.status === 'waiting';
  const canCancel = isOutgoing && transfer.status !== 'completing' && transfer.status !== 'cancelling';
  const etaText = waiting ? 'Waiting for phone' : transfer.speedBps > 0 ? `${formatEta(transfer.etaSeconds)} left` : 'Calculating…';
  const title = waiting
    ? 'Open the page on the phone and tap Save'
    : isOutgoing
      ? `${transfer.mode === 'move' ? 'Moving' : 'Sending'} to ${transfer.peerName}`
      : `Receiving from ${transfer.peerName}`;

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await onCancel(transfer.id);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not cancel the transfer.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <article className={`transfer-card transfer-card--${transfer.direction}`} aria-label={activeLabel(transfer)}>
      <div className="transfer-card-top">
        <span className={`transfer-direction transfer-direction--${transfer.direction}`} aria-hidden="true">
          {isOutgoing ? <ArrowUpRight size={19} /> : <ArrowDownLeft size={19} />}
        </span>
        <div className="transfer-info">
          <div className="transfer-title-row">
            <h3>{title}</h3>
            <span className="mode-chip">{transfer.mode === 'move' ? 'Move' : 'Copy'}</span>
          </div>
          <p className="transfer-sub">
            {activeLabel(transfer)}
            <span className="dot-sep">·</span>
            {transfer.filesTotal === 0
              ? 'Empty folders'
              : `${transfer.filesDone} of ${pluralize(transfer.filesTotal, 'file')}`}
          </p>
        </div>
        <div className="transfer-speed">
          <strong>{formatSpeed(transfer.speedBps)}</strong>
          <span>{etaText}</span>
        </div>
        {isOutgoing && (
          <button
            type="button"
            className="icon-btn icon-btn--danger"
            onClick={handleCancel}
            disabled={!canCancel || cancelling}
            title={canCancel ? 'Cancel transfer' : 'This transfer is finishing up'}
            aria-label={`Cancel transfer to ${transfer.peerName}`}
          >
            {cancelling || transfer.status === 'cancelling' ? <LoaderCircle size={16} className="spin" /> : <X size={17} />}
          </button>
        )}
      </div>
      <div
        className={`progress-track${transfer.totalBytes === 0 && percent === 0 ? ' progress-track--indeterminate' : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-label={`${activeLabel(transfer)} progress`}
      >
        <div className="progress-fill" style={{ width: `${Math.max(percent, percent > 0 ? 2 : 0)}%` }} />
      </div>
      <div className="transfer-card-bottom">
        <span>
          {formatBytes(transfer.transferredBytes)} of {formatBytes(transfer.totalBytes)}
        </span>
        <span>{Math.round(percent)}%</span>
      </div>
    </article>
  );
}

function HistoryRow({
  entry,
  receiveDir,
  onShowInFolder,
}: {
  entry: TransferDto;
  receiveDir: string;
  onShowInFolder: (targetPath: string) => void;
}) {
  const outgoing = entry.direction === 'out';
  const completed = entry.status === 'completed';
  const failed = entry.status === 'failed';
  const hasWarning = entry.status === 'completed' && Boolean(entry.warning);
  const title = outgoing
    ? `${entry.mode === 'move' ? 'Moved to' : 'Sent to'} ${entry.peerName}`
    : `${entry.mode === 'move' ? 'Moved from' : 'Received from'} ${entry.peerName}`;
  const timeValue = entry.completedAt || entry.updatedAt || entry.createdAt;
  const folderTarget = entry.targetDir || receiveDir;

  return (
    <li className="history-row">
      <span
        className={`history-icon${failed ? ' history-icon--failed' : !completed ? ' history-icon--cancelled' : hasWarning ? ' history-icon--warning' : outgoing ? ' history-icon--out' : ' history-icon--in'}`}
        aria-hidden="true"
      >
        {failed ? <XCircle size={19} /> : !completed ? <X size={19} /> : hasWarning ? <TriangleAlert size={19} /> : outgoing ? <ArrowUpRight size={19} /> : <ArrowDownLeft size={19} />}
      </span>
      <div className="history-main">
        <div className="history-title-line">
          <h3>{title}</h3>
          <span className={`status-pill status-pill--${failed ? 'failed' : !completed ? 'cancelled' : hasWarning ? 'warning' : 'completed'}`}>
            {failed ? 'Failed' : !completed ? 'Cancelled' : hasWarning ? 'Completed with warning' : 'Completed'}
          </span>
          {entry.mode === 'move' && <span className="mode-chip">Move</span>}
        </div>
        <p className="history-meta" title={formatFullDate(timeValue)}>
          <Clock size={13} /> {formatRelativeTime(timeValue)}
          <span className="dot-sep">·</span>
          {pluralize(entry.filesTotal, 'file')}
          <span className="dot-sep">·</span>
          {formatBytes(entry.totalBytes)}
        </p>
        {entry.error && <p className="history-message history-message--error">{entry.error}</p>}
        {entry.warning && <p className="history-message history-message--warning">{entry.warning}</p>}
      </div>
      {!outgoing && completed && (
        <button type="button" className="btn btn-ghost btn-sm history-action" onClick={() => onShowInFolder(folderTarget)} title="Show in folder">
          <FolderOpen size={15} /> Show in folder
        </button>
      )}
    </li>
  );
}

export default function ActivityView({
  active,
  history,
  receiveDir,
  onCancel,
  onClearHistory,
  onOpenReceiveDir,
  onShowInFolder,
  onGoSend,
  onError,
}: ActivityViewProps) {
  const [clearing, setClearing] = useState(false);

  const handleClear = async () => {
    setClearing(true);
    try {
      await onClearHistory();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not clear history.');
    } finally {
      setClearing(false);
    }
  };

  const empty = active.length === 0 && history.length === 0;

  return (
    <div className="view view--activity">
      <header className="view-header view-header--row">
        <div>
          <span className="eyebrow">Activity</span>
          <h1>Transfers</h1>
          <p>Watch transfers in progress and revisit everything you&apos;ve sent or received.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={onOpenReceiveDir}>
          <FolderOpen size={16} /> Receive folder
        </button>
      </header>

      {empty ? (
        <div className="empty-card">
          <EmptyState
            icon={History}
            title="Nothing transferred yet"
            description="Send a file to a paired computer or connected phone and its progress will show up here. Everything you send or receive is listed for later."
            action={
              <button type="button" className="btn btn-primary" onClick={onGoSend}>
                <Send size={16} /> Send your first file
              </button>
            }
          />
        </div>
      ) : (
        <>
          {active.length > 0 && (
            <section className="section-block" aria-labelledby="in-progress-heading">
              <div className="section-head">
                <h2 id="in-progress-heading">
                  In progress <span className="count-badge count-badge--live">{active.length}</span>
                </h2>
                {active.some((transfer) => transfer.status === 'waiting') && (
                  <span className="searching-indicator">
                    <span className="pulse-dot" /> Waiting for a phone to save from its browser
                  </span>
                )}
              </div>
              <div className="transfer-stack">
                {active.map((transfer) => (
                  <ActiveTransferCard key={transfer.id} transfer={transfer} onCancel={onCancel} onError={onError} />
                ))}
              </div>
            </section>
          )}

          <section className="section-block" aria-labelledby="history-heading">
            <div className="section-head section-head--row">
              <h2 id="history-heading">
                History {history.length > 0 && <span className="count-badge">{history.length}</span>}
              </h2>
              {history.length > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleClear} disabled={clearing}>
                  {clearing ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />} Clear history
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <div className="history-empty">
                <CheckCircle2 size={18} />
                <span>Finished transfers will be listed here. Nothing has completed yet.</span>
              </div>
            ) : (
              <ul className="history-list">
                {history.map((entry) => (
                  <HistoryRow key={entry.id} entry={entry} receiveDir={receiveDir} onShowInFolder={onShowInFolder} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
