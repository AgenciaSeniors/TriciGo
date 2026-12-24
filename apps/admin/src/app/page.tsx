'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, Ban, Car, CheckCircle2, Flame, MapPin, Route, UserCheck, Wallet, type LucideIcon } from 'lucide-react';
import { adminService, type DashboardMetrics } from '@tricigo/api/services/admin';
import { panelReadService, type PanelRide } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { canOpenPanelPath } from '@tricigo/utils/adminPanelAccess';
import type { DriverProfileWithUser } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { useAdminUser } from '@/lib/useAdminUser';
import { usePanelRole } from '@/lib/panelRole';
import { getDashboardMetricsShared } from '@/lib/dashboardMetrics';
import { DashboardHero } from '@/components/dashboard/DashboardHero';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { ActivityRow } from '@/components/dashboard/ActivityRow';
import { SosAlertBanner } from '@/components/dashboard/SosAlertBanner';
import { StuckRideBanner } from '@/components/dashboard/StuckRideBanner';
import { waitingQueues } from '@/components/dashboard/waitingQueues';
import { getStatusMeta } from '@/lib/status-registry';
import { TestChip } from '@/components/ui/TestChip';
import { TestAccountsNote } from '@/components/ui/TestAccountsNote';

/** A count nobody could read is a dash, never a zero. */
function shown(n: number | null | undefined): string {
  return n == null ? '—' : String(n);
}

function truncate(str: string, len: number) {
  if (!str) return '—';
  return str.length > len ? str.slice(0, len) + '…' : str;
}

function relativeTime(date: string | Date | null | undefined) {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  const diff = Math.round((Date.now() - d.getTime()) / 1000);
  if (diff < 60) return 'hace un momento';
  if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
  if (diff < 86_400) return `hace ${Math.floor(diff / 3600)} h`;
  return `hace ${Math.floor(diff / 86_400)} d`;
}

export default function DashboardPage() {
  const { t } = useTranslation('admin');
  const { email } = useAdminUser();
  const { role } = usePanelRole();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [recentRides, setRecentRides] = useState<PanelRide[]>([]);
  // null: the read failed, which is not an empty queue.
  const [toReview, setToReview] = useState<DriverProfileWithUser[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function fetchDashboard() {
      // Each read on its own: one that fails keeps what it showed and does not blank the others.
      const [metricsData, rides, drivers] = await Promise.allSettled([
        getDashboardMetricsShared(),
        // panel_rides (TG-143): the same rows, with the test-account marks.
        panelReadService.getRides({}, 0, 6),
        adminService.getDriversByStatus('under_review', 0, 5),
      ]);
      if (cancelled) return;
      if (metricsData.status === 'fulfilled') setMetrics(metricsData.value);
      if (rides.status === 'fulfilled') setRecentRides(rides.value);
      if (drivers.status === 'fulfilled') setToReview(drivers.value);
      setLoading(false);
    }

    void fetchDashboard();
    const interval = setInterval(() => void fetchDashboard(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // /earnings is for admins, and the server gives nobody else the commission (00737).
  const canSeeCommission = role !== null && canOpenPanelPath(role, '/earnings');
  const queues = waitingQueues(metrics, role);

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <SosAlertBanner />
      <StuckRideBanner />
      <DashboardHero name={email} />

      {/* Each number links to the list that explains it, with the same filter. Business numbers leave
          out test accounts (TG-143) and their links hide them too; work queues keep them. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <KpiCard
          variant="hero"
          tone="primary"
          icon={Flame}
          label={t('home.active_rides')}
          value={shown(metrics?.active_rides)}
          hint={t('home.active_rides_hint', { searching: shown(metrics?.searching_rides) })}
          href="/live-map"
          loading={loading}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-2">
          <TestAccountsNote className="text-[11.5px] text-ink-subtle sm:col-span-2" />
          <KpiCard
            tone="success"
            icon={Car}
            label={t('home.online')}
            value={shown(metrics?.online_with_signal)}
            hint={t('home.online_hint')}
            href="/drivers?connection=online&tests=hide"
            loading={loading}
          />
          <KpiCard
            icon={Route}
            label={t('home.requested_today')}
            value={shown(metrics?.total_rides_today)}
            hint={t('home.requested_today_hint')}
            href="/rides?day=today&tests=hide"
            loading={loading}
          />
          <KpiCard
            tone="success"
            icon={CheckCircle2}
            label={t('home.completed_today')}
            value={shown(metrics?.completed_today)}
            hint={t('home.of_requested_today')}
            href="/rides?day=today&status=completed&tests=hide"
            loading={loading}
          />
          <KpiCard
            icon={Ban}
            label={t('home.canceled_today')}
            value={shown(metrics?.canceled_today)}
            hint={t('home.of_requested_today')}
            href="/rides?day=today&status=canceled&tests=hide"
            loading={loading}
          />
          {canSeeCommission && (
            <KpiCard
              className="sm:col-span-2"
              tone="primary"
              icon={Wallet}
              label={t('home.commission_today')}
              value={metrics?.commission_today == null ? '—' : formatCUP(metrics.commission_today).replace(/CUP/i, '').trim()}
              unit="CUP"
              hint={t('home.commission_today_hint')}
              href="/earnings"
              loading={loading}
            />
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={t('home.waiting_title')} description={t('home.waiting_description')}>
          <div className="divide-y divide-line">
            {queues.map((q) => (
              <ActivityRow
                key={q.id}
                icon={q.icon}
                tone={q.count ? q.tone : 'default'}
                primary={t(q.labelKey)}
                secondary={t(q.bodyKey)}
                trailing={<span className="font-mono text-[15px] font-semibold text-ink">{loading ? '…' : shown(q.count)}</span>}
                href={q.href}
              />
            ))}
          </div>
        </SectionCard>

        <SectionCard
          title={t('home.review_title')}
          description={t('home.review_description')}
          action={{ label: t('home.review_action'), href: '/drivers?status=under_review' }}
        >
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 py-2">
                  <div className="h-9 w-9 animate-pulse rounded-xl bg-surface-sunken" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-32 animate-pulse rounded bg-surface-sunken" />
                    <div className="h-2.5 w-20 animate-pulse rounded bg-surface-sunken" />
                  </div>
                </div>
              ))}
            </div>
          ) : toReview === null ? (
            <p className="py-8 text-center text-[12px] text-ink-muted">{t('home.review_error')}</p>
          ) : toReview.length === 0 ? (
            <EmptyState icon={UserCheck} tone="success" title={t('home.review_empty_title')} body={t('home.review_empty_body')} />
          ) : (
            <div className="divide-y divide-line">
              {toReview.map((driver) => {
                const d = driver as unknown as { users: { full_name?: string; phone?: string } };
                return (
                  <ActivityRow
                    key={driver.id}
                    icon={UserCheck}
                    tone="warning"
                    primary={d.users?.full_name || 'Sin nombre'}
                    secondary={d.users?.phone || 'Sin teléfono registrado'}
                    trailing={
                      <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted hover:text-ink">
                        Revisar <ArrowRight className="h-3 w-3" />
                      </span>
                    }
                    href={`/drivers/${driver.id}`}
                  />
                );
              })}
            </div>
          )}
          {/* Apart from the queue: nobody can approve a request that was never sent. */}
          {metrics?.unfinished_signups != null && (
            <a
              href="/drivers?status=pending_verification"
              className="mt-3 block border-t border-line pt-3 text-[12px] text-ink-muted hover:text-ink"
            >
              {t('home.unfinished', { total: metrics.unfinished_signups })}
            </a>
          )}
        </SectionCard>
      </div>

      <SectionCard
        eyebrow="Últimos seis"
        title="Viajes recientes"
        description="Las solicitudes más recientes, en cualquier estado."
        action={{ label: 'Ver todos', href: '/rides' }}
      >
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 py-2">
                <div className="h-9 w-9 animate-pulse rounded-xl bg-surface-sunken" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3 w-56 animate-pulse rounded bg-surface-sunken" />
                  <div className="h-2.5 w-40 animate-pulse rounded bg-surface-sunken" />
                </div>
              </div>
            ))}
          </div>
        ) : recentRides.length === 0 ? (
          <EmptyState
            icon={MapPin}
            tone="default"
            title="Cuba duerme tranquila"
            body="Aún no hay viajes hoy. Cuando lleguen, los verás aquí en tiempo real."
          />
        ) : (
          <div className="divide-y divide-line">
            {recentRides.map((ride) => {
              const meta = getStatusMeta('ride', ride.status);
              return (
                <ActivityRow
                  key={ride.id}
                  icon={MapPin}
                  tone={meta.tone}
                  primary={
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{truncate(ride.pickup_address, 28)}</span>
                      <ArrowRight className="h-3 w-3 flex-shrink-0 text-ink-subtle" />
                      <span className="truncate text-ink-muted">{truncate(ride.dropoff_address, 28)}</span>
                      {(ride.customer_is_test === true || ride.driver_is_test === true) && <TestChip />}
                    </span>
                  }
                  secondary={
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px]">{ride.id.slice(0, 8)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{relativeTime(ride.created_at)}</span>
                    </span>
                  }
                  trailing={
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${toneBadge(meta.tone)}`}>
                      {meta.label}
                    </span>
                  }
                  href={`/rides/${ride.id}`}
                />
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

function toneBadge(tone: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info') {
  switch (tone) {
    case 'primary':
      return 'bg-primary-500/10 text-primary-700 dark:text-primary-400';
    case 'success':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400';
    case 'warning':
      return 'bg-amber-500/10 text-amber-800 dark:text-amber-400';
    case 'danger':
      return 'bg-red-500/10 text-red-700 dark:text-red-400';
    case 'info':
      return 'bg-sky-500/10 text-sky-700 dark:text-sky-400';
    default:
      return 'bg-surface-sunken text-ink-muted';
  }
}

function EmptyState({
  icon: Icon,
  tone,
  title,
  body,
}: {
  icon: LucideIcon;
  tone: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info';
  title: string;
  body: string;
}) {
  const bg =
    tone === 'success'
      ? 'bg-emerald-500/10 text-emerald-500'
      : tone === 'danger'
        ? 'bg-red-500/10 text-red-500'
        : tone === 'warning'
          ? 'bg-amber-500/10 text-amber-500'
          : tone === 'info'
            ? 'bg-sky-500/10 text-sky-500'
            : tone === 'primary'
              ? 'bg-primary-500/10 text-primary-500'
              : 'bg-surface-sunken text-ink-muted';
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${bg}`}>
        <Icon className="h-5 w-5" strokeWidth={1.8} />
      </span>
      <div>
        <p className="font-display text-title-sm font-semibold text-ink">{title}</p>
        <p className="mt-1 max-w-[28ch] text-[12px] text-ink-muted">{body}</p>
      </div>
    </div>
  );
}
