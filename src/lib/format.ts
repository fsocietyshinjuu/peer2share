export function formatBytes(bytes: number, precision?: number): string {
  const value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value;
  let index = -1;
  do {
    size /= 1024;
    index += 1;
  } while (size >= 1024 && index < units.length - 1);
  const digits = precision ?? (size >= 100 ? 0 : size >= 10 ? 1 : 2);
  return `${size.toFixed(digits)} ${units[index]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!bytesPerSecond || bytesPerSecond < 1) return '—';
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds <= 0) return 'Done';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours}h ${restMinutes}m` : `${hours}h`;
}

export function formatRelativeTime(iso: string | number | null | undefined, now = Date.now()): string {
  if (!iso) return 'Never';
  const time = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const diff = now - time;
  if (diff >= 0 && diff < 45_000) return 'Just now';
  if (diff >= 0 && diff < 3_600_000) {
    const minutes = Math.max(1, Math.round(diff / 60_000));
    return `${minutes} min ago`;
  }
  const date = new Date(time);
  const today = new Date(now);
  const sameDay = date.toDateString() === today.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const timeLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
  if (sameDay) return `Today, ${timeLabel}`;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${timeLabel}`;
  const sameYear = date.getFullYear() === today.getFullYear();
  const dayLabel = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
  return `${dayLabel}, ${timeLabel}`;
}

export function formatFullDate(iso: string | number | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function expiresLabel(expiresAt: string, now = Date.now()): string {
  const remaining = Date.parse(expiresAt) - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return 'Expired';
  if (remaining < 60_000) return 'Expires in under a minute';
  const totalMinutes = Math.ceil(remaining / 60_000);
  if (totalMinutes < 60) return `Expires in ${totalMinutes} min`;
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (totalHours < 24) return minutes > 0 ? `Expires in ${totalHours} hr ${minutes} min` : `Expires in ${totalHours} hr`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0 ? `Expires in ${days} d ${hours} hr` : `Expires in ${days} d`;
}

export function platformLabel(platform: string): string {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  if (platform === 'android') return 'Android';
  if (platform === 'ios') return 'iPhone / iPad';
  if (platform === 'mobile') return 'Phone or tablet';
  return 'Desktop';
}

export function baseName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || filePath;
}

export function joinPath(parent: string, child: string): string {
  if (!parent) return child;
  const separator = parent.includes('\\') ? '\\' : '/';
  return `${parent.replace(/[\\/]+$/, '')}${separator}${child}`;
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural || `${singular}s`}`;
}

export function selectionSummary(items: { isDir: boolean; size: number; fileCount: number }[]): string {
  const fileCount = items.reduce((total, item) => total + item.fileCount, 0);
  const totalBytes = items.reduce((total, item) => total + item.size, 0);
  const folderCount = items.filter((item) => item.isDir).length;
  const parts: string[] = [];
  if (folderCount > 0) parts.push(pluralize(folderCount, 'folder'));
  if (fileCount > 0 || folderCount === 0) parts.push(pluralize(fileCount, 'file'));
  parts.push(formatBytes(totalBytes));
  return parts.join(' · ');
}
