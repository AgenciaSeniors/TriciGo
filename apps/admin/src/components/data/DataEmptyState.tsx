'use client';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

export type DataEmptyTone = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

type Action =
  | { label: string; onClick: () => void; href?: never }
  | { label: string; href: string; onClick?: never };

type Props = {
  icon: LucideIcon;
  tone?: DataEmptyTone;
  title: string;
  body?: ReactNode;
  action?: Action;
  /** Adds extra vertical padding for standalone (non-card-embedded) usage */
  standalone?: boolean;
};

const ACTION =
  'inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-ink px-[20px] py-1.5 text-xs font-medium text-surface transition-opacity hover:opacity-90 lg:min-h-9';

const TONE_BG: Record<DataEmptyTone, string> = {
  default: 'bg-surface-sunken text-ink-muted',
  primary: 'bg-primary-500/10 text-primary-700 dark:text-primary-400',
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  danger: 'bg-red-500/10 text-red-700 dark:text-red-400',
  info: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
};

export function DataEmptyState({
  icon: Icon,
  tone = 'default',
  title,
  body,
  action,
  standalone,
}: Props) {
  return (
    <div
      className={`flex flex-col items-center gap-3 text-center ${standalone ? 'py-16' : 'py-10'}`}
    >
      <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${TONE_BG[tone]}`}>
        <Icon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <div className="flex max-w-full flex-col items-center [overflow-wrap:anywhere]">
        <p className="font-display text-[0.9375rem] font-semibold text-ink">{title}</p>
        {/* Centered as a block too: under a title longer than 32 characters it leaned to the left. */}
        {body && <p className="mt-1 max-w-[32ch] text-xs text-ink-muted">{body}</p>}
      </div>
      {action &&
        (action.href ? (
          <Link
            href={action.href}
            className={ACTION}
          >
            {action.label}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : (
          <button
            type="button"
            onClick={action.onClick}
            className={ACTION}
          >
            {action.label}
          </button>
        ))}
    </div>
  );
}
