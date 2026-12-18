'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

// TG-155: the header every /settings/* page shares, the same shape as the
// hub (/settings) and the redesigned pages: a way back, the eyebrow, the
// display title, an optional description and actions on the right.
interface SettingsHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Pages that some roles open without the hub (weather for operators) hide the link. */
  showBack?: boolean;
}

export function SettingsHeader({ title, description, actions, showBack = true }: SettingsHeaderProps) {
  const { t } = useTranslation('admin');
  return (
    <div className="mb-6 flex flex-col gap-3">
      {showBack && (
        <Link
          href="/settings"
          className="inline-flex w-fit items-center gap-1.5 text-[12.5px] font-medium text-primary-700 hover:underline dark:text-primary-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t('panel_settings.back')}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('settings_hub.page_eyebrow', { defaultValue: 'Sistema · ajustes' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">{title}</h1>
          {description && <p className="mt-0.5 text-[12.5px] text-ink-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** Placeholder blocks while a settings page loads (it replaces the bare "Cargando…" line). */
export function SettingsSkeleton({ rows = 4 }: { rows?: number }) {
  const { t } = useTranslation('admin');
  return (
    <div role="status" aria-label={t('panel_settings.loading')} className="admin-card space-y-3 p-5">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4">
          <div className="h-3 w-1/4 animate-pulse rounded bg-surface-sunken" />
          <div className="h-3 flex-1 animate-pulse rounded bg-surface-sunken" />
        </div>
      ))}
    </div>
  );
}

/** The same placeholder inside a table body: a few pulsing rows across colSpan cells. */
export function SettingsSkeletonRow({ colSpan }: { colSpan: number }) {
  const { t } = useTranslation('admin');
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-4">
        <div role="status" aria-label={t('panel_settings.loading')} className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-3 animate-pulse rounded bg-surface-sunken" />
          ))}
        </div>
      </td>
    </tr>
  );
}
