import type { ReactNode } from 'react';

// TG-155: the redesign's page title (the shape of /support, /disputes and the
// settings hub): a mono eyebrow over a display h1. Pages put their own
// badges and actions around it.
export function PageTitle({ eyebrow, children }: { eyebrow: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[0.625rem] font-semibold uppercase tracking-[0.18em] text-ink-subtle">{eyebrow}</p>
      <h1 className="break-words font-display text-[1.625rem] font-semibold tracking-[-0.02em] text-ink md:text-[1.875rem]">{children}</h1>
    </div>
  );
}
