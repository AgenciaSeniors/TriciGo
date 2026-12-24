'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gift } from 'lucide-react';
import { referralService, type ReferralReview } from '@tricigo/api/services/referral';
import { formatCUP, formatTRC, getErrorMessage } from '@tricigo/utils';
import { PersonCell } from '@/components/data/PersonCell';
import { useTranslation } from '@tricigo/i18n';
import type { Referral, ReferralStatus } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { StatusBadge } from '@/components/data/StatusBadge';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { ReferralAmountsCard } from '@/components/referrals/ReferralAmountsCard';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { formatAdminDate } from '@/lib/formatDate';
import { usePanelCan } from '@/lib/usePanelCan';

const PAGE_SIZE = 20;

type Filter = 'all' | ReferralStatus;

/** Nothing that the person confirmed has changed. */
function sameReward(a: ReferralReview, b: ReferralReview): boolean {
  return a.referrer_cup === b.referrer_cup
    && a.invitee_cup === b.invitee_cup
    && a.crossed_referral_id === b.crossed_referral_id
    && (a.invitee_rides === 0) === (b.invitee_rides === 0);
}

export default function ReferralsPage() {
  const { t } = useTranslation('admin');
  // 00642: marketing reads referrals; rewarding or invalidating one moves money, so it stays with admins.
  // 00666: admins and marketing both edit the four referral amounts (the "Montos" card).
  const { can } = usePanelCan();

  const TABS: StatusTab<Filter>[] = useMemo(() => [
    { id: 'all', label: t('referrals.filter_all', { defaultValue: 'Todos' }) },
    { id: 'pending', label: t('referrals.filter_pending', { defaultValue: 'Pendientes' }), tone: 'warning' },
    { id: 'rewarded', label: t('referrals.filter_rewarded', { defaultValue: 'Premiados' }), tone: 'success' },
    { id: 'invalidated', label: t('referrals.filter_invalidated', { defaultValue: 'Invalidados' }), tone: 'danger' },
  ], [t]);
  const { showToast } = useToast();

  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortState | null>({ columnId: 'created_at', direction: 'desc' });
  const [stats, setStats] = useState({
    total: 0,
    pending: 0,
    rewarded: 0,
    invalidated: 0,
    total_bonus_paid_cup: 0,
  });
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    action: () => void | Promise<void>;
    title: string;
    message: string;
    confirmLabel?: string;
    variant?: 'danger' | 'warning' | 'default';
  }>({ open: false, action: () => {}, title: '', message: '' });

  // What the server says about the rows of this page (00799); null while it loads or if it failed.
  const [review, setReview] = useState<Record<string, ReferralReview> | null>(null);
  const [reviewFailed, setReviewFailed] = useState(false);
  const rewardLock = useRef(false);

  const beginRequest = useRequestGuard();
  const fetchData = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    setReview(null);
    setReviewFailed(false);
    try {
      const statusFilter = filter === 'all' ? undefined : filter;
      const [result, statsData] = await Promise.all([
        referralService.getAllReferrals(page, PAGE_SIZE, statusFilter),
        referralService.getReferralStats(),
      ]);
      if (!isLatest()) return;
      setReferrals(result.data);
      setStats(statsData);
      setLoading(false);
      // Apart: without it the list still shows who invited whom.
      try {
        const rows = await referralService.getReferralReview(result.data.map((r) => r.id));
        if (isLatest()) setReview(rows);
      } catch {
        if (isLatest()) setReviewFailed(true);
      }
    } catch (err) {
      if (!isLatest()) return;
      setReferrals([]);
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [page, filter, beginRequest]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const sortedReferrals = useMemo(() => {
    if (!sort) return referrals;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof Referral;
    return [...referrals].sort((a, b) => {
      const av = a[key] as unknown;
      const bv = b[key] as unknown;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }, [referrals, sort]);

  /**
   * Paying uses the server's figures, read when the dialog opens and again on confirm: whoever is
   * invited can be approved as a driver, or the amounts can change, while somebody decides.
   */
  const openReward = async (ref: Referral, shown?: ReferralReview) => {
    if (rewardLock.current) return;
    rewardLock.current = true;
    try {
      let now: ReferralReview | undefined;
      try {
        now = (await referralService.getReferralReview([ref.id]))[ref.id];
      } catch {
        showToast('error', t('referrals.reward_quote_error', { defaultValue: 'No pudimos calcular cuánto se paga, así que no se premió nada. Intenta de nuevo.' }));
        return;
      }
      if (!now || now.pending_days === null || now.referrer_cup === null) {
        showToast('warning', t('referrals.reward_not_pending', { defaultValue: 'Ese referido ya no está pendiente. No se premió nada.' }));
        await fetchData();
        return;
      }
      if (now.phone_rewarded) {
        showToast('warning', t('referrals.reward_phone_taken', { defaultValue: 'El teléfono de la persona invitada ya cobró un premio de referido. No se paga otro.' }));
        return;
      }
      if (now.referrer_cup <= 0) {
        showToast('warning', t('referrals.reward_zero', { defaultValue: 'El monto está en 0, así que no hay nada que pagar. Revisa Montos de referidos.' }));
        return;
      }
      if (shown && sameReward(shown, now)) {
        await referralService.rewardReferral(ref.id);
        showToast('success', t('referrals.reward_success', { defaultValue: 'Referido premiado' }));
        await fetchData();
        return;
      }
      const quote = now;
      setConfirmModal({
        open: true,
        title: t('referrals.reward_title', { defaultValue: 'Premiar referido' }),
        message: rewardMessage(ref, quote, shown !== undefined),
        confirmLabel: t('referrals.reward_submit', { defaultValue: 'Sí, premiar' }),
        variant: quote.crossed_referral_id ? 'warning' : 'default',
        action: async () => {
          setConfirmModal((prev) => ({ ...prev, open: false }));
          await openReward(ref, quote);
        },
      });
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      rewardLock.current = false;
    }
  };

  const rewardMessage = (ref: Referral, quote: ReferralReview, changed: boolean): string =>
    [
      changed && t('referrals.reward_changed', { defaultValue: 'Cambió mientras confirmabas. Revísalo otra vez.' }),
      t('referrals.reward_pays', {
        defaultValue: '{{name}} recibe {{amount}}.',
        name: ref.referrer?.full_name?.trim() || t('referrals.reward_who_invited', { defaultValue: 'Quien invitó' }),
        amount: formatTRC(quote.referrer_cup ?? 0),
      }),
      !!quote.invitee_cup && t('referrals.reward_pays_welcome', {
        defaultValue: '{{name}} recibe {{amount}} de bienvenida.',
        name: ref.referee?.full_name?.trim() || t('referrals.reward_who_joined', { defaultValue: 'La persona invitada' }),
        amount: formatTRC(quote.invitee_cup),
      }),
      quote.invitee_rides === 0 && t('referrals.reward_not_traveled', { defaultValue: 'La persona invitada todavía no viajó.' }),
      !!quote.crossed_referral_id && t('referrals.reward_crossed', { defaultValue: 'Ojo: las dos personas se invitaron entre sí.' }),
    ].filter(Boolean).join('\n');

  const handleInvalidate = (ref: Referral) => {
    setConfirmModal({
      open: true,
      title: t('referrals.invalidate_title', { defaultValue: 'Invalidar referido' }),
      message: t('referrals.invalidate_confirm', { defaultValue: 'Esta acción marca el referido como inválido. No se puede deshacer.' }),
      variant: 'danger',
      action: async () => {
        setConfirmModal((prev) => ({ ...prev, open: false }));
        try {
          await referralService.invalidateReferral(ref.id);
          showToast('success', t('referrals.invalidate_success', { defaultValue: 'Referido invalidado' }));
          await fetchData();
        } catch (err) {
          showToast('error', getErrorMessage(err));
        }
      },
    });
  };

  const conversionRate = stats.total > 0 ? ((stats.rewarded / stats.total) * 100).toFixed(1) : '0';

  const columns: DataColumn<Referral>[] = useMemo(
    () => [
      {
        id: 'code',
        header: t('referrals.col_code', { defaultValue: 'Código' }),
        cell: (r) => <span className="font-semibold tracking-wider text-ink">{r.code}</span>,
        primary: true,
        mono: true,
        width: '160px',
      },
      {
        id: 'referrer_id',
        header: t('referrals.col_referrer', { defaultValue: 'Referente' }),
        cell: (r) => <PersonCell id={r.referrer_id} person={r.referrer} />,
      },
      {
        id: 'referee_id',
        header: t('referrals.col_referee', { defaultValue: 'Referido' }),
        cell: (r) => <PersonCell id={r.referee_id} person={r.referee} />,
      },
      {
        id: 'status',
        header: t('referrals.col_status', { defaultValue: 'Estado' }),
        cell: (r) => (
          <span className="flex flex-wrap items-center gap-1">
            <StatusBadge domain="referral" status={r.status} />
            {review?.[r.id]?.crossed_referral_id && (
              <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                {t('referrals.crossed', { defaultValue: 'Cruzado' })}
              </span>
            )}
          </span>
        ),
        sortKey: 'status',
        width: '140px',
      },
      {
        id: 'invitee_rides',
        header: t('referrals.col_traveled', { defaultValue: '¿Viajó?' }),
        cell: (r) => {
          const row = review?.[r.id];
          if (!row) return <span className="text-ink-subtle">—</span>;
          return (
            <span className="text-ink-muted" title={t('referrals.traveled_help', { defaultValue: 'Viajes completados de la persona invitada. No cuentan los que hizo con quien la invitó.' })}>
              {row.invitee_rides > 0
                ? t('referrals.traveled_yes', { defaultValue: 'Sí · {{n}}', n: row.invitee_rides })
                : t('referrals.traveled_no', { defaultValue: 'No' })}
            </span>
          );
        },
        hideBelow: 'lg',
        width: '100px',
      },
      {
        id: 'bonus_amount',
        header: t('referrals.col_bonus', { defaultValue: 'Bonus' }),
        // Pending: what rewarding it pays now. Rewarded: what was paid. bonus_amount is only the value
        // stored when the code was applied, and it is wrong for an invited driver. In TriciCoin: it goes
        // into a wallet. The configured amounts, in the card above, are in CUP.
        cell: (r) => {
          const row = review?.[r.id];
          const amount = row?.referrer_cup ?? (r.status === 'rewarded' ? r.bonus_amount : null);
          return (
            <span className="flex flex-col items-end">
              <span className="whitespace-nowrap font-medium text-ink">{amount === null ? '—' : formatTRC(amount)}</span>
              {row?.phone_rewarded ? (
                <span className="font-sans text-[11px] text-ink-muted">{t('referrals.phone_rewarded', { defaultValue: 'Su teléfono ya cobró' })}</span>
              ) : row?.invitee_cup ? (
                <span className="font-sans text-[11px] text-ink-muted">
                  {t('referrals.welcome_extra', { defaultValue: '+ {{amount}} de bienvenida', amount: formatTRC(row.invitee_cup) })}
                </span>
              ) : null}
            </span>
          );
        },
        align: 'right',
        mono: true,
        width: '140px',
        secondary: true,
      },
      {
        id: 'created_at',
        header: t('referrals.col_date', { defaultValue: 'Fecha' }),
        cell: (r) => {
          const days = review?.[r.id]?.pending_days ?? null;
          return (
            <span className="flex flex-col text-ink-muted">
              <span>{formatAdminDate(r.created_at)}</span>
              {days !== null && (
                <span className="text-[11px]">
                  {days === 0
                    ? t('referrals.pending_less_than_day', { defaultValue: 'Pendiente hace menos de 1 día' })
                    : t('referrals.pending_days', { defaultValue: 'Pendiente hace {{count}} días', count: days })}
                </span>
              )}
            </span>
          );
        },
        sortKey: 'created_at',
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [t, review],
  );
  const anyCrossed = referrals.some((r) => review?.[r.id]?.crossed_referral_id);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
          {t('referrals.page_eyebrow', { defaultValue: 'Crecimiento · referidos' })}
        </p>
        <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
          {t('referrals.title', { defaultValue: 'Referidos' })}
        </h1>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">
          {t('referrals.page_description_prefix', { defaultValue: 'Cada código que trae a alguien nuevo vale oro. Tasa de conversión actual:' })}{' '}
          <span className="font-semibold text-ink">{conversionRate}%</span>.
        </p>
      </div>

      <ReferralAmountsCard readOnly={!can('referrals.amounts')} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiCard label={t('referrals.kpi_total', { defaultValue: 'Total' })} value={String(stats.total)} loading={loading} />
        <KpiCard label={t('referrals.kpi_pending', { defaultValue: 'Pendientes' })} value={String(stats.pending)} tone="warning" loading={loading} />
        <KpiCard label={t('referrals.kpi_rewarded', { defaultValue: 'Premiados' })} value={String(stats.rewarded)} tone="success" loading={loading} />
        <KpiCard
          label={t('referrals.kpi_invalidated', { defaultValue: 'Invalidados' })}
          value={String(stats.invalidated)}
          tone={stats.invalidated > 0 ? 'danger' : 'default'}
          loading={loading}
        />
        <KpiCard
          label={t('referrals.kpi_paid', { defaultValue: 'Pagado total' })}
          value={formatCUP(stats.total_bonus_paid_cup).replace('CUP', '').trim()}
          unit="CUP"
          tone="primary"
          loading={loading}
        />
      </div>

      <FilterBar<Filter>
        sticky
        tabs={TABS}
        activeTab={filter}
        onTabChange={(id) => {
          setFilter(id);
          setPage(0);
        }}
      />

      {reviewFailed && (
        <div role="alert" className="admin-card flex flex-wrap items-center gap-x-3 gap-y-1 border-red-500/30 bg-red-500/5 px-5 py-3 text-[13px] text-red-700 dark:text-red-400">
          <span>{t('referrals.review_error', { defaultValue: 'No pudimos calcular los importes ni revisar los cruces.' })}</span>
          <button type="button" onClick={() => void fetchData()} className="font-medium underline underline-offset-2">
            {t('referrals.review_retry', { defaultValue: 'Reintentar' })}
          </button>
        </div>
      )}
      {anyCrossed && (
        <p role="note" className="admin-card border-amber-500/40 bg-amber-500/5 px-5 py-3 text-[13px] text-ink">
          {t('referrals.crossed_note', { defaultValue: '«Cruzado»: las dos personas se invitaron entre sí. Revísalo antes de premiar. El panel no invalida nada solo.' })}
        </p>
      )}

      <DataTable<Referral>
        columns={columns}
        rows={sortedReferrals}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void fetchData()}
        empty={{
          icon: Gift,
          title: t('referrals.empty_title', { defaultValue: 'Sin referidos' }),
          body: t('referrals.empty_body', { defaultValue: 'Nadie invitó gente todavía. Cuando suceda, vas a ver la actividad aquí.' }),
        }}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore: referrals.length === PAGE_SIZE }}
        onPaginationChange={(next) => setPage(next.page)}
        rowActions={!can('referrals.rewards') ? undefined : [
          {
            label: t('referrals.action_reward', { defaultValue: 'Premiar' }),
            visible: (r) => r.status === 'pending',
            onClick: (r) => void openReward(r),
          },
          {
            label: t('referrals.action_invalidate', { defaultValue: 'Invalidar' }),
            tone: 'danger',
            visible: (r) => r.status === 'pending',
            onClick: handleInvalidate,
          },
        ]}
      />

      <AdminConfirmModal
        open={confirmModal.open}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmLabel={confirmModal.confirmLabel}
        variant={confirmModal.variant}
        onConfirm={confirmModal.action}
        onCancel={() => setConfirmModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
