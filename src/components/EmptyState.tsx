import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export default function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  tone = 'violet',
  compact = false,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  tone?: 'violet' | 'cyan' | 'amber';
  compact?: boolean;
}) {
  return (
    <div className={`empty-state${compact ? ' empty-state--compact' : ''}`}>
      <div className={`empty-visual empty-visual--${tone}`} aria-hidden="true">
        <span className="empty-ring empty-ring--one" />
        <span className="empty-ring empty-ring--two" />
        <span className="empty-icon">
          <Icon size={compact ? 22 : 28} strokeWidth={1.8} />
        </span>
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
