'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoreVertical } from 'lucide-react';

export interface ActionsMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** danger = red (destroys or stops something), warning = orange. */
  tone?: 'danger' | 'warning' | 'default';
}

interface ActionsMenuProps {
  /** Text of the button that opens the menu. With `compact` it is only the accessible name. */
  label: string;
  items: ActionsMenuItem[];
  /** A small icon button, for table rows. */
  compact?: boolean;
  align?: 'left' | 'right';
}

const TONE: Record<NonNullable<ActionsMenuItem['tone']>, string> = {
  // -700 on the panel surface passes AA in light mode; -400 in dark mode.
  danger: 'text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20',
  warning: 'text-orange-700 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-900/20',
  default: 'text-ink hover:bg-surface-sunken',
};

/**
 * A menu kept apart from the everyday buttons, for actions that destroy or stop something
 * (TG-140): reject, suspend, block, delete, deactivate. It renders nothing when it has no items.
 */
export function ActionsMenu({ label, items, compact = false, align = 'right' }: ActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        className={
          compact
            ? 'inline-flex h-7 w-7 items-center justify-center rounded text-ink-muted hover:bg-surface-sunken'
            : 'inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface-elevated px-3 text-sm font-medium text-ink hover:bg-surface-sunken transition-colors'
        }
      >
        {!compact && label}
        <MoreVertical size={14} />
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute z-20 mt-1 w-56 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-line bg-surface-elevated py-1 shadow-lg ${
            align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          }`}
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${TONE[item.tone ?? 'default']}`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
