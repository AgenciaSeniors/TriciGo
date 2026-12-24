'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

type Props = {
  title: string;
  /** Small eyebrow shown above the title */
  eyebrow?: string;
  description?: string;
  /** Link rendered on the right of the header */
  action?: { label: string; href: string };
  children: ReactNode;
  className?: string;
  /** When true, padding around children is removed (for lists / maps that want bleed) */
  bleed?: boolean;
};

export function SectionCard({
  title,
  eyebrow,
  description,
  action,
  children,
  className = '',
  bleed,
}: Props) {
  return (
    <section className={`admin-card flex flex-col overflow-hidden ${className}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-[16px] pb-3 pt-5 sm:px-[20px]">
        <div className="min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]">
          {eyebrow && (
            <p className="mb-1 font-mono text-[0.625rem] font-medium uppercase tracking-[0.18em] text-ink-subtle">
              {eyebrow}
            </p>
          )}
          <h2 className="font-display text-[1.0625rem] font-semibold tracking-tight text-ink">
            {title}
          </h2>
          {description && <p className="mt-1 text-xs text-ink-muted">{description}</p>}
        </div>
        {action && (
          <Link
            href={action.href}
            className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-surface px-[16px] py-1 text-[0.6875rem] font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink lg:min-h-7 lg:px-[10px]"
          >
            {action.label}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        )}
      </header>
      <div className={bleed ? '' : 'px-[16px] pb-5 sm:px-[20px]'}>{children}</div>
    </section>
  );
}
