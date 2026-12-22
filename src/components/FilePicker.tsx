import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { FilePlus, FileText, Folder, FolderPlus, LoaderCircle, Plus, UploadCloud, X } from 'lucide-react';
import { formatBytes, pluralize } from '../lib/format';

export interface PickedFile {
  path: string;
  name: string;
  isDir: boolean;
  size: number | null;
  fileCount: number | null;
}

interface FilePickerProps {
  items: PickedFile[];
  onAddPaths: (paths: string[]) => void | Promise<void>;
  onBrowseFiles: () => void;
  onBrowseFolders: () => void;
  onRemove: (path: string) => void;
  onClear: () => void;
  onError: (message: string) => void;
  busy?: boolean;
  dense?: boolean;
  title?: string;
  hint?: string;
  addLabel?: string;
}

function itemMeta(item: PickedFile): string {
  if (item.isDir) {
    if (item.fileCount === null) return 'Folder';
    const pieces = ['Folder', pluralize(item.fileCount, 'file')];
    if (item.size !== null) pieces.push(formatBytes(item.size));
    return pieces.join(' · ');
  }
  return item.size === null ? 'File' : formatBytes(item.size);
}

function queueSummary(items: PickedFile[]): string {
  const folders = items.filter((item) => item.isDir).length;
  const files = items.reduce((total, item) => total + (item.fileCount ?? (item.isDir ? 0 : 1)), 0);
  const knownBytes = items.every((item) => item.size !== null) ? items.reduce((total, item) => total + (item.size || 0), 0) : null;
  const parts = [pluralize(items.length, 'item')];
  if (files > 0) parts.push(pluralize(files, 'file'));
  else if (folders > 0) parts.push(pluralize(folders, 'folder'));
  if (knownBytes !== null && knownBytes > 0) parts.push(formatBytes(knownBytes));
  return parts.join(' · ');
}

export default function FilePicker({
  items,
  onAddPaths,
  onBrowseFiles,
  onBrowseFolders,
  onRemove,
  onClear,
  onError,
  busy = false,
  dense = false,
  title = 'Drop files or folders here',
  hint = 'Send any file or folder, no matter the size. Nothing is uploaded to the cloud.',
  addLabel = 'Add',
}: FilePickerProps) {
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types || []).includes('Files');

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDragOver(false);
    const files = Array.from(event.dataTransfer.files || []);
    const paths = Array.from(new Set(files.map((file) => window.peer2share.getPathForFile(file)).filter(Boolean)));
    if (paths.length === 0) {
      onError('Drop files or folders from your computer to add them here.');
      return;
    }
    try {
      await onAddPaths(paths);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Those items could not be added.');
    }
  };

  return (
    <div
      className={`file-picker${dragOver ? ' is-dragging' : ''}${items.length > 0 ? ' has-items' : ''}${dense ? ' file-picker--dense' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      aria-busy={busy}
    >
      {items.length === 0 ? (
        <div className="dropzone">
          <span className="dropzone-halo" aria-hidden="true" />
          <div className="dropzone-icon" aria-hidden="true">
            {busy ? <LoaderCircle size={28} className="spin" /> : <UploadCloud size={28} strokeWidth={1.8} />}
          </div>
          <h3>{title}</h3>
          <p>{hint}</p>
          <div className="dropzone-actions">
            <button type="button" className="btn btn-primary" onClick={onBrowseFiles} disabled={busy}>
              <FilePlus size={17} /> Choose files
            </button>
            <button type="button" className="btn btn-secondary" onClick={onBrowseFolders} disabled={busy}>
              <FolderPlus size={17} /> Choose folder
            </button>
          </div>
        </div>
      ) : (
        <div className="queue">
          <div className="queue-head">
            <div>
              <span className="eyebrow">Ready when you are</span>
              <h3>{queueSummary(items)}</h3>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClear} disabled={busy}>
              Clear
            </button>
          </div>
          <ul className="queue-list" aria-label="Selected items">
            {items.map((item) => (
              <li key={item.path} className="queue-row">
                <span className={`queue-icon${item.isDir ? ' queue-icon--folder' : ''}`} aria-hidden="true">
                  {item.isDir ? <Folder size={19} strokeWidth={1.8} /> : <FileText size={19} strokeWidth={1.8} />}
                </span>
                <span className="queue-text">
                  <span className="queue-name" title={item.name}>{item.name}</span>
                  <span className="queue-meta">{itemMeta(item)}</span>
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onRemove(item.path)}
                  aria-label={`Remove ${item.name}`}
                  title="Remove"
                  disabled={busy}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
          <div className="queue-foot">
            <div className="queue-add">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onBrowseFiles} disabled={busy}>
                <Plus size={15} /> {addLabel} files
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onBrowseFolders} disabled={busy}>
                <FolderPlus size={15} /> {addLabel} folder
              </button>
            </div>
            <span className="queue-hint">
              <UploadCloud size={15} /> Drop more here
            </span>
          </div>
        </div>
      )}
      {dragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <UploadCloud size={30} />
          <span>Drop to add</span>
        </div>
      )}
    </div>
  );
}
