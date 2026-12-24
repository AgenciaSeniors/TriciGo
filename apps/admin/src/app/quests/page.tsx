'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Trophy } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { questService } from '@tricigo/api/services/quest';
import type { Quest } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { utcIsoToHavanaLocal } from '@tricigo/utils/date';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { PeriodCell } from '@/components/data/PeriodCell';
import { otherLabel } from '@/lib/labels';

const PAGE_SIZE = 20;

type Filter = 'all' | 'active' | 'expired' | 'inactive';

type QuestState = 'active' | 'expired' | 'inactive';

function questState(q: Quest): QuestState {
  // The last day counts whole, on Cuba's calendar. As an instant, '2026-12-31' is UTC midnight:
  // 20:00 of the 30th in Cuba, and the quest read "Expirada" all through its last day.
  const today = utcIsoToHavanaLocal(new Date().toISOString()).slice(0, 10);
  if (q.end_date < today) return 'expired';
  return q.is_active ? 'active' : 'inactive';
}

const STATE_CLASS: Record<QuestState, string> = {
  active: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  expired: 'bg-surface-sunken text-ink-muted',
  inactive: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
};

/**
 * Quests are frozen (TG-142, decision D09): the driver app shows "+N CUP" and nothing pays
 * reward_cup, so the panel neither creates nor turns one on. Turning one off stays, and nothing
 * here touches the drivers' progress. Bring the form back only with a server-side payout.
 */
export default function QuestsPage() {
  const { t } = useTranslation('admin');
  const questTypeLabel = (type: string): string => {
    const fallbacks: Record<string, string> = {
      trip_count: 'Número de viajes', earnings: 'Ganancias', rating: 'Calificación',
      hours_online: 'Horas en línea', peak_hours: 'Horas pico',
    };
    return t(`quests.type_${type}`, { defaultValue: fallbacks[type] ?? otherLabel(t) });
  };
  const stateLabel = (s: QuestState): string => {
    const fallbacks: Record<QuestState, string> = { active: 'Activa', expired: 'Expirada', inactive: 'Inactiva' };
    return t(`quests.state_${s}`, { defaultValue: fallbacks[s] });
  };
  const TABS: StatusTab<Filter>[] = [
    { id: 'all', label: t('quests.filter_all', { defaultValue: 'Todas' }) },
    { id: 'active', label: t('quests.filter_active', { defaultValue: 'Activas' }), tone: 'success' },
    { id: 'inactive', label: t('quests.filter_inactive', { defaultValue: 'Inactivas' }), tone: 'warning' },
    { id: 'expired', label: t('quests.filter_expired', { defaultValue: 'Expiradas' }) },
  ];
  const { showToast } = useToast();
  const [quests, setQuests] = useState<Quest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortState | null>({ columnId: 'start_date', direction: 'desc' });
  const [turningOff, setTurningOff] = useState<Quest | null>(null);
  const closeConfirm = useCallback(() => setTurningOff(null), []);

  const loadQuests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await questService.getAllQuests(page, PAGE_SIZE);
      setQuests(data);
    } catch (err) {
      setQuests([]);
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadQuests();
  }, [loadQuests]);

  const filteredQuests = useMemo(() => {
    let rows = quests;
    if (filter !== 'all') {
      rows = rows.filter((q) => questState(q) === filter);
    }
    if (!sort) return rows;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof Quest;
    return [...rows].sort((a, b) => {
      const av = a[key] as unknown;
      const bv = b[key] as unknown;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }, [quests, filter, sort]);

  const handleDeactivate = async (q: Quest) => {
    try {
      if (await questService.deactivateQuest(q.id)) {
        setQuests((prev) => prev.map((x) => (x.id === q.id ? { ...x, is_active: false } : x)));
        showToast('success', t('quests.toast_deactivated'));
      } else {
        showToast('warning', t('quests.toast_gone'));
        await loadQuests();
      }
    } catch (err) {
      showToast('error', getErrorMessage(err));
    }
  };

  // reward_cup is WHOLE CUP (the driver app reads the same column with
  // formatCUP, which treats it as whole CUP — no centavos). Do NOT ÷100.
  function formatCurrency(cup: number): string {
    return `${cup.toLocaleString('es-CU')} CUP`;
  }

  const columns: DataColumn<Quest>[] = useMemo(
    () => [
      {
        id: 'title_es',
        header: t('quests.col_quest', { defaultValue: 'Misión' }),
        cell: (q) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-ink">{q.title_es}</span>
            {q.description_es && (
              <span className="truncate text-[11.5px] text-ink-muted">{q.description_es}</span>
            )}
          </span>
        ),
        primary: true,
        sortKey: 'title_es',
      },
      {
        id: 'quest_type',
        header: t('quests.col_type', { defaultValue: 'Tipo' }),
        cell: (q) => (
          <span className="inline-flex items-center rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-400">
            {questTypeLabel(q.quest_type)}
          </span>
        ),
        width: '160px',
      },
      {
        id: 'state',
        header: t('quests.col_state', { defaultValue: 'Estado' }),
        cell: (q) => {
          const s = questState(q);
          return (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${STATE_CLASS[s]}`}>
              {stateLabel(s)}
            </span>
          );
        },
        width: '110px',
      },
      {
        id: 'target_value',
        header: t('quests.col_target', { defaultValue: 'Objetivo' }),
        cell: (q) => q.target_value,
        align: 'right',
        mono: true,
        hideBelow: 'md',
        width: '100px',
      },
      {
        id: 'reward_cup',
        header: t('quests.col_reward', { defaultValue: 'Recompensa' }),
        cell: (q) => <span className="font-medium text-ink">{formatCurrency(q.reward_cup)}</span>,
        align: 'right',
        mono: true,
        width: '150px',
        secondary: true,
      },
      {
        id: 'start_date',
        header: t('quests.col_period', { defaultValue: 'Periodo' }),
        cell: (q) => <PeriodCell from={q.start_date} until={q.end_date} />,
        hideBelow: 'lg',
        width: '200px',
        sortKey: 'start_date',
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t],
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
          {t('quests.page_eyebrow', { defaultValue: 'Crecimiento · misiones' })}
        </p>
        <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
          {t('quests.title', { defaultValue: 'Misiones' })}
        </h1>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">
          {t('quests.page_description', { defaultValue: 'Desafíos con recompensa para conductores. Gana retención con metas claras.' })}
        </p>
      </div>

      <p role="note" className="admin-card border-amber-500/40 bg-amber-500/5 px-5 py-3 text-[13px] text-ink">
        {t('quests.frozen_body')}
      </p>

      <FilterBar<Filter>
        sticky
        tabs={TABS}
        activeTab={filter}
        onTabChange={setFilter}
      />

      <DataTable<Quest>
        columns={columns}
        rows={filteredQuests}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void loadQuests()}
        empty={{
          icon: Trophy,
          title: t('quests.empty_title', { defaultValue: 'Sin misiones' }),
          body: t('quests.empty_body'),
        }}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore: quests.length === PAGE_SIZE }}
        onPaginationChange={(next) => setPage(next.page)}
        rowActions={[
          {
            label: t('quests.action_deactivate', { defaultValue: 'Desactivar' }),
            visible: (q) => q.is_active,
            onClick: setTurningOff,
          },
        ]}
      />

      <AdminConfirmModal
        open={!!turningOff}
        title={t('quests.deactivate_title')}
        message={t('quests.deactivate_confirm', { title: turningOff?.title_es ?? '' })}
        confirmLabel={t('quests.deactivate_submit')}
        variant="warning"
        onConfirm={async () => {
          if (!turningOff) return;
          setTurningOff(null);
          await handleDeactivate(turningOff);
        }}
        onCancel={closeConfirm}
      />
    </div>
  );
}
