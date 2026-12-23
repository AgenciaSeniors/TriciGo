'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Flame,
  History,
  Hourglass,
  Loader2,
  MapPinned,
  SearchX,
  Snowflake,
  Sparkles,
  UserCog,
  Users as UsersIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { AppError, campaignService, cityService, type SegmentCountKey, type SegmentUser } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { useToast } from '@/components/ui/AdminToast';
import { exportToCsv } from '@/lib/exportCsv';
import { formatAdminDate } from '@/lib/formatDate';
import { TestAccountsNote } from '@/components/ui/TestAccountsNote';

// The passenger segments of Campaigns (00707): the server decides who is in each one
// (admin_segment_counts / admin_segment_users), so this page shows who a campaign would reach.
type SegmentType = SegmentCountKey | 'by_city';

type City = { id: string; name: string; slug: string };

const PAGE_SIZE = 20;

const SEGMENT_ORDER: SegmentType[] = [
  'never_rode',
  'missed_ride',
  'lapsed',
  'new_users',
  'power_users',
  'inactive',
  'by_city',
];

const SEGMENT_META: Record<
  SegmentType,
  { icon: LucideIcon; tone: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info' }
> = {
  never_rode: { icon: Hourglass, tone: 'info' },
  missed_ride: { icon: SearchX, tone: 'danger' },
  lapsed: { icon: History, tone: 'warning' },
  new_users: { icon: Sparkles, tone: 'success' },
  power_users: { icon: Flame, tone: 'primary' },
  inactive: { icon: Snowflake, tone: 'warning' },
  by_city: { icon: MapPinned, tone: 'info' },
};

const EMPTY_COUNTS: Record<SegmentType, number | null> = {
  never_rode: null,
  missed_ride: null,
  lapsed: null,
  new_users: null,
  power_users: null,
  inactive: null,
  by_city: null,
};

export default function SegmentsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();

  const segmentLabel = (type: SegmentType): string => {
    const fallbacks: Record<SegmentType, string> = {
      never_rode: 'Nunca pidieron',
      missed_ride: 'Sin chofer',
      lapsed: 'Viajaron, +30 días sin pedir',
      new_users: 'Recién llegados',
      power_users: 'Los que más piden',
      inactive: 'Inactivos',
      by_city: 'Por provincia',
    };
    return t(`segments.type_${type}`, { defaultValue: fallbacks[type] });
  };
  const segmentDescription = (type: SegmentType): string => {
    const fallbacks: Record<SegmentType, string> = {
      never_rode: 'Se registraron y nunca pidieron un viaje.',
      missed_ride: 'Pidieron, no consiguieron chofer y no volvieron a viajar. La lista de Sin chofer, sin los conductores.',
      lapsed: 'Viajaron al menos una vez y no piden nada hace más de 30 días.',
      new_users: 'Se registraron en los últimos 7 días.',
      power_users: 'Pidieron más de 10 viajes.',
      inactive: 'No pidieron nada en 30 días. Incluye a quien nunca pidió.',
      by_city: 'Pasajeros de una provincia.',
    };
    return t(`segments.desc_${type}`, { defaultValue: fallbacks[type] });
  };

  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<SegmentType, number | null>>(EMPTY_COUNTS);
  const [countsLoading, setCountsLoading] = useState(true);

  const [activeSegment, setActiveSegment] = useState<SegmentType | null>(null);
  const [users, setUsers] = useState<SegmentUser[]>([]);
  const [total, setTotal] = useState(0);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);

  const [cities, setCities] = useState<City[]>([]);
  const [citiesFailed, setCitiesFailed] = useState(false);
  const [selectedCityId, setSelectedCityId] = useState('');

  // Only the latest request may fill the table: switching segments fast must not show an older page.
  const requestRef = useRef(0);
  // A preview is independent of other lists. The same province can be selected twice (TG-289).
  const previewRef = useRef(0);

  const loadCities = useCallback(() => {
    setCitiesFailed(false);
    cityService.getAllCities().then(setCities).catch(() => setCitiesFailed(true));
  }, []);
  useEffect(loadCities, [loadCities]);

  // On a phone the list opens under eight cards: without this, «Ver usuarios» seemed to do nothing.
  const listRef = useRef<HTMLDivElement>(null);
  const reveal = () => listRef.current?.scrollIntoView?.({ block: 'start' });
  useEffect(() => {
    if (activeSegment) reveal();
  }, [activeSegment]);

  // A missing segment RPC carries a specific code even though its status is 503.
  const segmentErrorMessage = useCallback((err: unknown) => {
    if (err instanceof AppError && err.code === 'SEGMENTS_UNAVAILABLE') {
      return t('segments.unavailable', { defaultValue: err.message });
    }
    return getErrorMessage(err);
  }, [t]);

  const loadCounts = useCallback(async () => {
    setCountsLoading(true);
    setError(null);
    try {
      const c = await campaignService.segmentCounts();
      setCounts((prev) => ({ ...prev, ...c }));
    } catch (err) {
      setError(segmentErrorMessage(err));
    } finally {
      setCountsLoading(false);
    }
  }, [segmentErrorMessage]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  const loadUsers = useCallback(async (segment: SegmentType, pageNum: number, cityId: string) => {
    const request = ++requestRef.current;
    setUsersLoading(true);
    setUsersError(null);
    try {
      const result = await campaignService.segmentUsers(segment, {
        cityId: segment === 'by_city' ? cityId : null,
        limit: PAGE_SIZE,
        offset: pageNum * PAGE_SIZE,
      });
      if (request !== requestRef.current) return;
      setUsers(result.users);
      setTotal(result.total);
      if (segment === 'by_city') {
        // Only a list we actually display supersedes the pending one-row preview.
        previewRef.current += 1;
        setCounts((prev) => ({ ...prev, by_city: result.total }));
      }
    } catch (err) {
      if (request !== requestRef.current) return;
      setUsers([]);
      setTotal(0);
      setUsersError(segmentErrorMessage(err));
    } finally {
      if (request === requestRef.current) setUsersLoading(false);
    }
  }, [segmentErrorMessage]);

  const handleViewUsers = (segment: SegmentType) => {
    setActiveSegment(segment);
    setPage(0);
    reveal();
    if (segment === 'by_city' && !selectedCityId) {
      setUsers([]);
      setTotal(0);
      return;
    }
    void loadUsers(segment, 0, selectedCityId);
  };

  const handlePageChange = (next: number) => {
    if (!activeSegment) return;
    setPage(next);
    void loadUsers(activeSegment, next, selectedCityId);
  };

  const handleCityChange = (cityId: string) => {
    setSelectedCityId(cityId);
    const preview = ++previewRef.current;
    setCounts((prev) => ({ ...prev, by_city: null }));
    if (!cityId) {
      if (activeSegment === 'by_city') {
        // Drop the previous province's list, and any page of it still on its way.
        requestRef.current += 1;
        setUsers([]);
        setTotal(0);
        setPage(0);
        setUsersLoading(false);
        setUsersError(null);
      }
      return;
    }
    if (activeSegment === 'by_city') {
      setPage(0);
      void loadUsers('by_city', 0, cityId);
    } else {
      campaignService
        .segmentUsers('by_city', { cityId, limit: 1 })
        .then((r) => {
          if (previewRef.current === preview) setCounts((prev) => ({ ...prev, by_city: r.total }));
        })
        .catch(() => {});
    }
  };

  const optInLabel = (v: boolean | null): string =>
    v === true
      ? t('segments.csv_yes', { defaultValue: 'Sí' })
      : v === false
        ? t('segments.csv_no', { defaultValue: 'No' })
        : t('segments.csv_unknown', { defaultValue: 'Sin respuesta' });

  const handleExportCSV = async () => {
    if (!activeSegment || exporting) return;
    if (activeSegment === 'by_city' && !selectedCityId) return;
    setExporting(true);
    try {
      const all = await campaignService.exportSegment(
        activeSegment,
        activeSegment === 'by_city' ? selectedCityId : null,
      );
      exportToCsv(
        all as unknown as Record<string, unknown>[],
        [
          { key: 'full_name', label: t('segments.csv_name', { defaultValue: 'Nombre' }) },
          { key: 'email', label: t('segments.csv_email', { defaultValue: 'Correo confirmado' }) },
          { key: 'phone', label: t('segments.csv_phone', { defaultValue: 'Teléfono' }) },
          { key: 'rides_count', label: t('segments.csv_rides', { defaultValue: 'Viajes pedidos' }) },
          {
            key: 'last_ride_at',
            label: t('segments.csv_last_ride', { defaultValue: 'Último pedido' }),
            format: (v) => (typeof v === 'string' ? v.split('T')[0] ?? '' : ''),
          },
          { key: 'city_name', label: t('segments.csv_city', { defaultValue: 'Ciudad' }) },
          {
            key: 'marketing_opt_in',
            label: t('segments.csv_marketing', { defaultValue: 'Acepta novedades' }),
            format: (v) => optInLabel(typeof v === 'boolean' ? v : null),
          },
        ],
        `segment_${activeSegment}`,
      );
      showToast('success', t('segments.export_done', { n: all.length, defaultValue: 'Se exportaron {{n}} personas.' }));
    } catch (err) {
      showToast('error', t('segments.export_error', {
        message: segmentErrorMessage(err),
        defaultValue: 'No se pudo exportar: {{message}}',
      }));
    } finally {
      setExporting(false);
    }
  };

  const columns: DataColumn<SegmentUser>[] = [
    {
      id: 'full_name',
      header: t('segments.col_name', { defaultValue: 'Nombre' }),
      cell: (u) => <span className="font-medium text-ink">{u.full_name || t('segments.no_name', { defaultValue: 'Sin nombre' })}</span>,
      primary: true,
    },
    {
      id: 'phone',
      header: t('segments.col_phone', { defaultValue: 'Teléfono' }),
      cell: (u) => u.phone ?? <span className="text-ink-subtle">—</span>,
      mono: true,
      hideBelow: 'md',
      width: '150px',
    },
    {
      id: 'email',
      header: t('segments.col_email', { defaultValue: 'Correo confirmado' }),
      // Match Users on desktop. A native title alone would leave a keyboard
      // user with only the ellipsis. The card already wraps at its own width.
      truncate: { maxWidth: '14rem', text: (u) => u.email },
      cell: (u) => u.email ? (
        <span
          tabIndex={0}
          className="block [overflow-wrap:anywhere] lg:truncate lg:focus:whitespace-normal focus-visible:px-1 focus-visible:-outline-offset-2"
        >
          {u.email}
        </span>
      ) : <span className="text-ink-subtle">—</span>,
      hideBelow: 'lg',
      secondary: true,
    },
    {
      id: 'rides_count',
      header: t('segments.col_rides', { defaultValue: 'Viajes pedidos' }),
      cell: (u) => u.rides_count,
      align: 'right',
      mono: true,
      width: '90px',
    },
    {
      id: 'last_ride_at',
      header: t('segments.col_last_ride', { defaultValue: 'Último pedido' }),
      cell: (u) => <span className="text-ink-muted">{formatAdminDate(u.last_ride_at)}</span>,
      hideBelow: 'lg',
      width: '170px',
    },
    {
      id: 'city_name',
      header: t('segments.col_city', { defaultValue: 'Ciudad' }),
      cell: (u) => u.city_name ?? <span className="text-ink-subtle">—</span>,
      hideBelow: 'lg',
      width: '150px',
    },
  ];

  const waitingForCity = activeSegment === 'by_city' && !selectedCityId;
  const canExport =
    !!activeSegment && total > 0 && !usersLoading && (activeSegment !== 'by_city' || !!selectedCityId);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
          {t('segments.page_eyebrow', { defaultValue: 'Crecimiento · segmentos' })}
        </p>
        <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
          {t('segments.title', { defaultValue: 'Segmentos' })}
        </h1>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">
          {t('segments.page_description', {
            defaultValue: 'Los mismos grupos de pasajeros que puedes elegir en Campañas. El CSV trae el segmento completo.',
          })}
        </p>
        {/* TG-143: segments leave out test accounts (decision E8). */}
        <TestAccountsNote />
      </div>

      {error && <AdminErrorBanner message={error} onRetry={() => void loadCounts()} />}

      {/* As many columns as fit, four at most: with enlarged text, four fixed ones cut the figures. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(14rem,21%)),1fr))] gap-4">
        {SEGMENT_ORDER.map((type) => {
          const meta = SEGMENT_META[type];
          const Icon = meta.icon;
          const active = activeSegment === type;
          const count = counts[type];
          return (
            <div
              key={type}
              className={`admin-card flex flex-col gap-3 p-5 transition-all ${
                active ? 'ring-2 ring-primary-500/40' : ''
              }`}
            >
              <KpiCard
                label={segmentLabel(type)}
                value={countsLoading && type !== 'by_city' ? '—' : count == null ? '—' : String(count)}
                tone={meta.tone}
                icon={Icon}
              />

              <p className="text-[12px] leading-snug text-ink-muted">{segmentDescription(type)}</p>

              {type === 'by_city' && citiesFailed && (
                <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                  {t('segments.cities_error')}{' '}
                  <button type="button" onClick={loadCities} className="min-h-11 font-medium underline lg:min-h-0">
                    {t('common.retry')}
                  </button>
                </p>
              )}
              {type === 'by_city' && !citiesFailed && (
                <select
                  value={selectedCityId}
                  onChange={(e) => handleCityChange(e.target.value)}
                  aria-label={t('segments.choose_city_aria', { defaultValue: 'Seleccionar ciudad' })}
                  className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
                >
                  <option value="">{t('segments.choose_city_placeholder', { defaultValue: 'Elige una ciudad' })}</option>
                  {cities.map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => handleViewUsers(type)}
                disabled={type === 'by_city' && !selectedCityId}
                // Eight buttons say «Ver usuarios»: the name adds whose.
                aria-label={`${t('segments.view_users', { defaultValue: 'Ver usuarios' })}: ${segmentLabel(type)}`}
                className="mt-auto inline-flex items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t('segments.view_users', { defaultValue: 'Ver usuarios' })}
              </button>
            </div>
          );
        })}
      </div>

      {activeSegment && (
        <div ref={listRef} className="scroll-mt-4">
        <SectionCard
          eyebrow={t('segments.section_result_eyebrow', { defaultValue: 'Resultado' })}
          title={segmentLabel(activeSegment)}
          // «0 personas» only when the server said so, not while it is asked nor when it did not answer.
          description={
            usersError
              ? t('pagination.total_unavailable')
              : usersLoading
                ? t('common.loading')
                : waitingForCity
                  ? undefined
                  : t('segments.total_label', { n: total, defaultValue: '{{n}} personas' })
          }
        >
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => void handleExportCSV()}
              disabled={!canExport || exporting}
              aria-busy={exporting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {exporting
                ? t('segments.exporting', { defaultValue: 'Exportando…' })
                : t('segments.export_all', { n: total, defaultValue: 'Exportar CSV ({{n}})' })}
            </button>
          </div>
          <DataTable<SegmentUser>
            columns={columns}
            rows={users}
            keyField="id"
            loading={usersLoading}
            error={usersError}
            onRetry={() => {
              if (activeSegment) void loadUsers(activeSegment, page, selectedCityId);
            }}
            empty={
              waitingForCity
                ? { icon: MapPinned, title: t('segments.pick_city_title'), body: t('segments.pick_city_body') }
                : {
                    icon: UsersIcon,
                    title: t('segments.empty_title', { defaultValue: 'Sin usuarios en este segmento' }),
                    body: t('segments.empty_body', { defaultValue: 'Todavía no hay nadie que cumpla las condiciones.' }),
                  }
            }
            pagination={{ page, pageSize: PAGE_SIZE, total }}
            onPaginationChange={(next) => handlePageChange(next.page)}
          />
        </SectionCard>
        </div>
      )}

      {!activeSegment && (
        <SectionCard
          eyebrow={t('segments.start_eyebrow', { defaultValue: 'Empieza por aquí' })}
          title={t('segments.start_title', { defaultValue: 'Elige un segmento arriba' })}
          description={t('segments.start_description', { defaultValue: 'Cada tarjeta abre la lista detallada de quiénes lo componen.' })}
        >
          <div className="flex items-center gap-3 text-[12.5px] text-ink-muted">
            <UserCog className="h-4 w-4" />
            {t('segments.start_hint', { defaultValue: 'Los segmentos se calculan sobre la última actividad registrada.' })}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
