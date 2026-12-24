'use client';

/**
 * NotificationBell — the header "Novedades" bell.
 *
 * Surfaces the team's actionable queues:
 *   - Open SOS incidents, realtime, via useSosAlerts (shared with the dashboard banner).
 *   - The counts of waitingQueues (incidents, drivers to approve, vehicles to review, tickets, businesses, places),
 *     from the same get_admin_dashboard_metrics RPC the dashboard polls. Only the queues whose page
 *     the role can open.
 *
 * The badge/dot only appears when there is something real to act on, and
 * each row links to the page where the admin resolves it. What could not be
 * read is said, never shown as an empty list. The panel opens and closes like
 * the header's other two (usePopover).
 */

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, Siren } from 'lucide-react';
import type { DashboardMetrics } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import { waitingQueues } from '@/components/dashboard/waitingQueues';
import { usePopover } from '@/components/ui/usePopover';
import { useSosAlerts } from '@/hooks/useSosAlerts';
import { getDashboardMetricsShared } from '@/lib/dashboardMetrics';
import { usePanelRole } from '@/lib/panelRole';

const TONE = {
  danger: 'bg-red-500/10 text-red-700 dark:text-red-400',
  warning: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
};

const ROW = 'flex min-h-11 gap-2.5 border-b border-line/60 px-[12px] py-2.5 hover:bg-surface-sunken focus-visible:-outline-offset-2';

export function NotificationBell() {
  const { t } = useTranslation('admin');
  const { open, close, toggle, rootRef, panelId, buttonProps } = usePopover();
  const summaryId = useId();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [failed, setFailed] = useState(false);
  const { role } = usePanelRole();
  const pathname = usePathname();
  const { alerts: sosAlerts, count: sosCount } = useSosAlerts();

  // maxAgeMs: the background poll takes an answer the dashboard got in the last
  // 20 s; opening the panel asks fresh.
  const refresh = useCallback(async (maxAgeMs?: number) => {
    try {
      setMetrics(await getDashboardMetricsShared(maxAgeMs));
      setFailed(false);
    } catch {
      // The SOS rows still arrive through realtime; the panel says the rest could not be read.
      setFailed(true);
    }
  }, []);

  // Keep the badge live even while the panel is closed (lightweight RPC).
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(id);
  }, [refresh]);

  // Fresh data the moment the panel opens.
  useEffect(() => {
    if (open) void refresh(0);
  }, [open, refresh]);

  // SOS rows are a subset of open_incidents — counting them again would
  // double-count, so the badge total excludes them explicitly.
  const allQueues = waitingQueues(metrics, role);
  const queues = allQueues.filter((q) => (q.count ?? 0) > 0);
  const total = queues.reduce((sum, q) => sum + (q.count ?? 0), 0);
  const hasUrgent = sosCount > 0;
  // "Nothing new" needs every queue read: a failed read, or a count 00737 has not added yet, is
  // not an empty queue.
  const isEmpty = !failed && sosCount === 0 && allQueues.length > 0 && allQueues.every((q) => q.count === 0);
  const unread = failed || (metrics !== null && allQueues.some((q) => q.count === null));
  // The badge is a drawing: this is what a screen reader hears after the button's name.
  const summary = [
    hasUrgent ? t('notifications_bell.sos') : '',
    total > 0 ? t('notifications_bell.waiting', { count: total }) : '',
  ].filter(Boolean).join('. ');

  return (
    // Not positioned on phones: the panel then hangs from the header, which is as wide as the
    // screen, and it cannot leave it.
    <div ref={rootRef} className="sm:relative">
      <button
        {...buttonProps}
        onClick={toggle}
        aria-label={t('notifications_bell.aria', { defaultValue: 'Novedades' })}
        aria-describedby={summary ? summaryId : undefined}
        className="relative inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink lg:h-[36px] lg:w-[36px]"
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
        {total > 0 ? (
          <span
            className={`absolute right-0 top-0 flex h-[min(1.125rem,20px)] min-w-[min(1.125rem,20px)] items-center justify-center rounded-full px-[4px] text-[length:min(0.6875rem,12px)] font-bold leading-none text-white ${hasUrgent ? 'bg-red-700' : 'bg-primary-700'}`}
            aria-hidden="true"
          >
            {total > 9 ? '9+' : total}
          </span>
        ) : hasUrgent ? (
          <span className="absolute right-2 top-2 flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
          </span>
        ) : null}
      </button>
      {summary && <span id={summaryId} className="sr-only">{summary}</span>}

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={t('notifications_bell.title', { defaultValue: 'Novedades' })}
          className="absolute inset-x-[12px] top-full z-50 mt-2 overflow-hidden rounded-xl border border-line bg-surface-elevated shadow-elev-3 animate-fade-in sm:inset-x-auto sm:right-0 sm:w-80"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line px-[12px] py-3">
            <span className="font-display text-sm font-semibold text-ink">
              {t('notifications_bell.title', { defaultValue: 'Novedades' })}
            </span>
            {total > 0 && (
              <span className="rounded-full bg-surface-sunken px-2 py-0.5 font-mono text-[0.6875rem] font-semibold text-ink-muted">
                {total}
              </span>
            )}
          </div>

          <div className="max-h-[max(120px,min(22rem,calc(100dvh-240px)))] overflow-y-auto">
            {/* Urgent: live SOS, each linking to its incident detail. */}
            {sosAlerts.map((a) => (
              <Link key={a.id} href={`/incidents/${a.id}`} onClick={close} className={`${ROW} items-start`}>
                <span className="mt-0.5 flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-700 dark:text-red-400">
                  <Siren className="h-[14px] w-[14px]" strokeWidth={2.2} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 break-words">
                  <p className="text-[0.8125rem] font-medium text-ink">
                    {t('notifications_bell.sos', { defaultValue: 'SOS activo' })}
                  </p>
                  <p className="line-clamp-2 text-xs text-ink-muted">
                    {a.description || t('notifications_bell.sos_body', { defaultValue: 'Incidente crítico abierto.' })}
                  </p>
                </div>
              </Link>
            ))}

            {queues.map((q) => {
              const Icon = q.icon;
              // A list reads the filter of its link when it opens: from that same page the link
              // has to load it again.
              const Row = pathname === q.href.split('?')[0] ? 'a' : Link;
              return (
                <Row key={q.id} href={q.href} onClick={close} className={`${ROW} flex-wrap items-center`}>
                  <span className={`flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-lg ${TONE[q.tone]}`}>
                    <Icon className="h-[14px] w-[14px]" strokeWidth={2} aria-hidden="true" />
                  </span>
                  {/* With enlarged text the number goes under the words instead of taking their room. */}
                  <div className="min-w-0 flex-[1_1_7rem] break-words">
                    <p className="text-[0.8125rem] font-medium text-ink">{t(q.labelKey)}</p>
                    <p className="text-xs text-ink-muted">{t(q.bodyKey)}</p>
                  </div>
                  <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[q.tone]}`}>{q.count}</span>
                </Row>
              );
            })}

            {/* Nothing to act on. */}
            {isEmpty && (
              <div className="flex flex-col items-center gap-2 px-[12px] py-8 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                  <Bell className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
                </span>
                <p className="font-display text-[0.8125rem] font-semibold text-ink">
                  {t('notifications_bell.empty_title', { defaultValue: 'Sin novedades' })}
                </p>
                <p className="max-w-[28ch] text-xs text-ink-muted">
                  {t('notifications_bell.empty_body', {
                    defaultValue: 'Todo en calma. Cuando algo necesite tu atención, aparecerá aquí.',
                  })}
                </p>
              </div>
            )}

            {/* Not read, or read in part: never an empty panel that passes for «nothing new». */}
            <div role="status">
              {unread ? (
                <div className="flex flex-wrap items-center justify-between gap-x-3 px-[12px] py-2">
                  <p className="min-w-0 text-xs text-ink-muted">{t('notifications_bell.unavailable')}</p>
                  <button
                    type="button"
                    onClick={() => void refresh(0)}
                    className="min-h-11 text-xs font-semibold text-primary-700 underline dark:text-primary-400"
                  >
                    {t('common.retry')}
                  </button>
                </div>
              ) : metrics === null ? (
                <p className="px-[12px] py-3 text-xs text-ink-muted">{t('common.loading')}</p>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
