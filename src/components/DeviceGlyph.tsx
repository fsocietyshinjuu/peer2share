import type { LucideIcon } from 'lucide-react';
import { Monitor, Laptop, Terminal, Smartphone, TabletSmartphone } from 'lucide-react';

export function platformIcon(platform: string): LucideIcon {
  if (platform === 'darwin') return Laptop;
  if (platform === 'linux') return Terminal;
  if (platform === 'android') return Smartphone;
  if (platform === 'ios') return TabletSmartphone;
  return Monitor;
}

export default function DeviceGlyph({
  platform,
  size = 'md',
  tone = 'violet',
}: {
  platform: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'violet' | 'cyan' | 'plain';
}) {
  const Icon = platformIcon(platform);
  return (
    <span className={`device-glyph device-glyph--${size} device-glyph--${tone}`} aria-hidden="true">
      <Icon size={size === 'lg' ? 26 : size === 'sm' ? 16 : 20} strokeWidth={1.9} />
    </span>
  );
}
