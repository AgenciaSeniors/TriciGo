'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { rideService, useScheduledPriceQuestions } from '@tricigo/api';
import { formatTRC, formatCUP, formatScheduledAt, getRelativeDay, formatTime, havanaLocalToUtcIso, rideCharge, riderChargedTotalTrc, generateHistoryCSV, rideHistoryStatus, appendNewById } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import type { Ride, ServiceTypeSlug, PaymentMethod } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { useShownAddress } from '@/lib/useShownAddress';
import { useRidePageSession } from '@/hooks/useRidePageSession';
import { WebEmptyState } from '@/components/WebEmptyState';
import { redirectToLogin } from '@/lib/loginReturn';
import { ChoiceMark } from '@/components/ui/ChoiceMark';
import { Wordmark } from '@/components/ui/Wordmark';
import { RouteCard } from '../track/RouteCard';
import { BackIcon } from '../track/icons';
import '../track/[id]/track.css';
import './rides.css';

/* ── Constants ── */
const PAGE_SIZE = 20;

// Service slugs in display order — labels are resolved via `t` inside the
// component (i18n key rides.service_<slug>).
const SERVICE_SLUGS = [
  'triciclo_basico',
  'triciclo_premium',
  'triciclo_cargo',
  'moto_standard',
  'moto_deportiva',
  'auto_standard',
  'auto_confort',
  'mensajeria',
  'bicicleta_envio',
] as const;

// Payment methods in display order — labels resolved via `t`
// (i18n key rides.payment_<method>).
const PAYMENT_METHODS = ['cash', 'tricicoin', 'mixed', 'corporate'] as const;

function getVehicleIcon(serviceType: string): string {
  if (serviceType.startsWith('triciclo')) return '/images/vehicles/triciclo.png';
  if (serviceType.startsWith('moto')) return '/images/vehicles/moto.png';
  if (serviceType.startsWith('auto')) return '/images/vehicles/auto.png';
  if (serviceType.startsWith('bicicleta')) return '/images/vehicles/bicicleta.png';
  if (serviceType === 'mensajeria') return '/images/vehicles/mensajeria.png';
  return '/images/vehicles/auto.png';
}

type TabFilter = 'all' | 'completed' | 'canceled';

/** A day of the date filters, from its first to its last minute in Cuba. Null while it is not a whole date. */
function cubaDayBound(day: string, time: '00:00' | '23:59'): string | null {
  try {
    return havanaLocalToUtcIso(`${day}T${time}`);
  } catch {
    return null;
  }
}

/* ── Page Component ── */
export default function RidesPage() {
  const session = useRidePageSession();
  // Another account in this browser, or none: nothing of the one before stays on the page.
  return <RideHistory key={session.userId ?? ''} {...session} />;
}

function RideHistory({ userId, authLoading }: { userId: string | null; authLoading: boolean }) {
  const { t, i18n } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const router = useRouter();

  // Service / payment labels (i18n). Slug → translated label, falling back
  // to the raw slug for unknown service types.
  const SERVICE_LABELS: Record<string, string> = {
    triciclo_basico: t('rides.service_triciclo_basico', { defaultValue: 'Triciclo' }),
    triciclo_premium: t('rides.service_triciclo_premium', { defaultValue: 'Triciclo Premium' }),
    triciclo_cargo: t('rides.service_triciclo_cargo', { defaultValue: 'Triciclo Cargo' }),
    moto_standard: t('rides.service_moto_standard', { defaultValue: 'Moto' }),
    moto_deportiva: t('rides.service_moto_deportiva', { defaultValue: 'Moto Deportiva' }),
    auto_standard: t('rides.service_auto_standard', { defaultValue: 'Auto' }),
    auto_confort: t('rides.service_auto_confort', { defaultValue: 'Confort' }),
    mensajeria: t('rides.service_mensajeria', { defaultValue: 'Mensajería' }),
    bicicleta_envio: t('rides.service_bicicleta_envio'),
  };

  const PAYMENT_LABELS: Record<string, string> = {
    cash: t('rides.payment_cash', { defaultValue: 'Efectivo' }),
    tricicoin: t('rides.payment_tricicoin', { defaultValue: 'TriciCoin' }),
    mixed: t('rides.payment_mixed', { defaultValue: 'Mixto' }),
    corporate: t('rides.payment_corporate', { defaultValue: 'Corporativo' }),
  };

  const TABS: { key: TabFilter; label: string }[] = [
    { key: 'all', label: t('rides.tab_all', { defaultValue: 'Todos' }) },
    { key: 'completed', label: t('rides.tab_completed', { defaultValue: 'Completados' }) },
    { key: 'canceled', label: t('rides.tab_canceled', { defaultValue: 'Cancelados' }) },
  ];

  const language = (['es', 'en', 'pt'] as const).find((code) => i18n.language?.startsWith(code)) ?? 'es';

  /* ── Date Grouping ── */
  const groupRidesByDate = (rides: Ride[]): { label: string; rides: Ride[] }[] => {
    const groups: Map<string, Ride[]> = new Map();
    for (const ride of rides) {
      const label = getRelativeDay(
        ride.created_at,
        t('rides.date_today', { defaultValue: 'Hoy' }),
        t('rides.date_yesterday', { defaultValue: 'Ayer' }),
      );
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(ride);
    }
    return Array.from(groups.entries()).map(([label, groupRides]) => ({ label, rides: groupRides }));
  };

  // Data
  const [rides, setRides] = useState<Ride[]>([]);
  // Upcoming scheduled rides (one-off future trips not yet dispatched). They
  // arrive in the same getRideHistoryFiltered payload — separated below.
  const [scheduledRides, setScheduledRides] = useState<Ride[]>([]);
  const priceQuestions = useScheduledPriceQuestions(scheduledRides);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  // "Cargar más" could not read the next page: said next to its button, which tries again.
  const [moreFailed, setMoreFailed] = useState(false);
  // Reads overlap: a refresh on focus next to "load more", or another filter. `query` changes
  // with the user and the filters, and an answer to an earlier one is dropped. `page` is the last
  // page on screen: the next one goes in only right after it.
  const listRef = useRef({ query: 0, page: -1 });

  // Filters
  const [activeTab, setActiveTab] = useState<TabFilter>('all');
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [showFilters, setShowFilters] = useState(false);

  // Load rides. Filters (status/service/payment/date) are passed as opts so
  // the service applies them server-side (getRideHistoryFiltered ya soporta
  // serviceType/paymentMethod/dateFrom/dateTo — parity con los filtros del
  // rides móvil).
  type LoadOpts = { tab: TabFilter; serviceType: string; paymentMethod: string; dateFrom: string; dateTo: string };
  const loadRides = useCallback(async (uid: string, pg: number, append: boolean, opts: LoadOpts, quiet = false) => {
    const query = listRef.current.query;
    if (append) { setLoadingMore(true); setMoreFailed(false); }
    // Coming back to the tab reads the list again without emptying it, and a failure keeps it.
    else if (!quiet) { setLoading(true); setFailed(false); }
    const from = opts.dateFrom ? cubaDayBound(opts.dateFrom, '00:00') : null;
    const to = opts.dateTo ? cubaDayBound(opts.dateTo, '23:59') : null;

    try {
      const data = await rideService.getRideHistoryFiltered({
        userId: uid,
        page: pg,
        pageSize: PAGE_SIZE,
        ...(opts.tab !== 'all' && { status: [opts.tab] }),
        ...(opts.serviceType !== 'all' && { serviceType: opts.serviceType as ServiceTypeSlug }),
        ...(opts.paymentMethod !== 'all' && { paymentMethod: opts.paymentMethod as PaymentMethod }),
        // Both ends of the filter are days of Cuba, in summer and in winter time.
        ...(from && { dateFrom: from }),
        ...(to && { dateTo: to.replace(':00.000Z', ':59.999Z') }),
      });
      if (query !== listRef.current.query) return;
      // A refresh landed meanwhile and cut the list back: the pages in between would be missing.
      if (append && listRef.current.page !== pg - 1) return;
      // History (completed, canceled, disputed) comes from getRideHistoryFiltered. Upcoming
      // scheduled rides are status='searching', which that query CANNOT return,
      // so fetch them via the dedicated getScheduledRides (page 0 owns the list).
      if (append) {
        // A ride that lands on top between two pages shifts the next one:
        // keep the first copy (hasMore below counts the page as it came).
        setRides((prev) => appendNewById(prev, data));
      } else {
        setRides(data);
        setFailed(false);
        // A failed read keeps the rides that were already there: an upcoming ride must not vanish.
        rideService.getScheduledRides(uid)
          .then((next) => { if (query === listRef.current.query) setScheduledRides(next); })
          .catch(() => { /* the next read */ });
      }
      setHasMore(data.length >= PAGE_SIZE);
      listRef.current.page = pg;
      setPage(pg);
    } catch (err) {
      console.error('Failed to load rides:', err);
      if (query !== listRef.current.query) return;
      if (append) setMoreFailed(true);
      else if (!quiet) setFailed(true);
    } finally {
      // Each read ends its own wait: a refresh does not free "load more" with its page pending.
      if (query === listRef.current.query) {
        if (append) setLoadingMore(false);
        else if (!quiet) setLoading(false);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentOpts = (): LoadOpts => ({ tab: activeTab, serviceType: serviceFilter, paymentMethod: paymentFilter, dateFrom, dateTo });

  useEffect(() => {
    if (!userId) return;
    listRef.current = { query: listRef.current.query + 1, page: -1 };
    setLoadingMore(false);
    setMoreFailed(false);
    loadRides(userId, 0, false, { tab: activeTab, serviceType: serviceFilter, paymentMethod: paymentFilter, dateFrom, dateTo });
  }, [userId, activeTab, serviceFilter, paymentFilter, dateFrom, dateTo, loadRides]);

  // Refetch when the tab regains focus (parity con el pull-to-refresh móvil) —
  // un viaje recién completado/cancelado en otra pestaña aparece al volver.
  useEffect(() => {
    if (!userId) return;
    const refresh = () => { if (!document.hidden) loadRides(userId, 0, false, { tab: activeTab, serviceType: serviceFilter, paymentMethod: paymentFilter, dateFrom, dateTo }, true); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [userId, activeTab, serviceFilter, paymentFilter, dateFrom, dateTo, loadRides]);

  // /book sends here with the hour of a ride that was already booked by the first try, whose answer was
  // lost: with that try's discount, not the last one confirmed (TG-84). Said once: a reload does not repeat it.
  const [keptAt, setKeptAt] = useState<string | null>(null);
  useEffect(() => {
    if (!userId) return;
    const kept = new URLSearchParams(window.location.search).get('kept');
    if (!kept) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (!Number.isNaN(Date.parse(kept))) setKeptAt(kept);
  }, [userId]);

  // Redirect if not authenticated
  useEffect(() => {
    if (!authLoading && !userId) redirectToLogin(router);
  }, [authLoading, userId, router]);

  // Auth gate
  if (authLoading || !userId) {
    return (
      <main className="page-main track-state">
        <Wordmark />
        <p role="status">{t('rides.loading', { defaultValue: 'Cargando...' })}</p>
      </main>
    );
  }

  const handleLoadMore = () => {
    if (loadingMore) return;
    loadRides(userId, page + 1, true, currentOpts());
  };

  const handleTabChange = (tab: TabFilter) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    setRides([]);
    setScheduledRides([]);
    setPage(0);
  };

  const filtersOn = serviceFilter !== 'all' || paymentFilter !== 'all' || !!dateFrom || !!dateTo;
  const clearFilters = () => { setServiceFilter('all'); setPaymentFilter('all'); setDateFrom(''); setDateTo(''); };

  // Export history to CSV (parity con generateHistoryCSV + share del rides móvil).
  // En web descargamos el archivo en vez de compartirlo.
  const handleExportCsv = () => {
    if (rides.length === 0) return;
    const csv = generateHistoryCSV(rides.map((r) => ({ ...r, pickup_address: shownAddress(r.pickup_address), dropoff_address: shownAddress(r.dropoff_address) })), language === 'en' ? 'en' : 'es');
    // BOM so Excel-Windows decodes the UTF-8 accents (Método, direcciones
    // cubanas) — same as the admin's exportCsv helper.
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tricigo-viajes-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const dateGroups = groupRidesByDate(rides);

  return (
    <main className="page-main rides-page">
      <div className="page-container">
        <Link href="/" className="track-back-link">
          <BackIcon size={18} /> {t('rides.back_home', { defaultValue: 'Volver al inicio' })}
        </Link>

        <h1 className="rides-heading">{t('rides.title', { defaultValue: 'Historial de viajes' })}</h1>

        {keptAt && (
          <div role="status" className="rides-kept">
            <strong>{t('common:schedule.done_title')}</strong>
            <p>{t('common:schedule.kept_first_msg', { when: formatScheduledAt(keptAt, language) })}</p>
          </div>
        )}

        {/* Filter Tabs */}
        <div className="rides-filter-tabs">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              className={`rides-filter-tab ${activeTab === tab.key ? 'rides-filter-tab--active' : ''}`}
              onClick={() => handleTabChange(tab.key)}
              aria-pressed={activeTab === tab.key}
            >
              {activeTab === tab.key && <ChoiceMark />}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Filtros avanzados (servicio / pago / fechas) — parity con los filtros
            del rides móvil; getRideHistoryFiltered los aplica server-side. */}
        <div className="rides-filters">
          <button
            type="button"
            className="rides-filters-toggle"
            onClick={() => setShowFilters((s) => !s)}
            aria-expanded={showFilters}
          >
            {showFilters ? t('rides.filters_less', { defaultValue: 'Menos filtros' }) : t('rides.filters_more', { defaultValue: 'Más filtros' })}
            {filtersOn ? t('rides.filters_active', { defaultValue: ' · activos' }) : ''}
          </button>
          {rides.length > 0 && (
            <button type="button" className="rides-filters-toggle" onClick={handleExportCsv} aria-label={t('rides.export_csv_aria', { defaultValue: 'Exportar historial a CSV' })}>
              {t('rides.export_csv', { defaultValue: 'Exportar CSV' })}
            </button>
          )}
          {showFilters && (
            <div className="rides-filters-fields">
              <label>
                {t('rides.filter_service', { defaultValue: 'Servicio' })}
                <select value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)} className="input-base">
                  <option value="all">{t('rides.filter_all', { defaultValue: 'Todos' })}</option>
                  {SERVICE_SLUGS.map((slug) => (
                    <option key={slug} value={slug}>{SERVICE_LABELS[slug]}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('rides.filter_payment', { defaultValue: 'Pago' })}
                <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} className="input-base">
                  <option value="all">{t('rides.filter_all', { defaultValue: 'Todos' })}</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{PAYMENT_LABELS[m]}</option>
                  ))}
                </select>
              </label>
              <label>
                {t('rides.filter_from', { defaultValue: 'Desde' })}
                <input type="date" value={dateFrom} max={dateTo || undefined} onChange={(e) => setDateFrom(e.target.value)} className="input-base" />
              </label>
              <label>
                {t('rides.filter_to', { defaultValue: 'Hasta' })}
                <input type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} className="input-base" />
              </label>
              {filtersOn && (
                <button type="button" className="track-btn" onClick={clearFilters}>
                  {t('rides.filter_clear', { defaultValue: 'Limpiar filtros' })}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Loading */}
        {loading && <WebSkeletonList count={4} />}

        {!loading && failed && (
          <div className="rides-problem">
            <p role="alert">{t('rides.error_loading', { defaultValue: 'No se pudieron cargar tus viajes. Revisa tu conexión e intenta de nuevo.' })}</p>
            <button type="button" className="track-btn track-btn--primary" onClick={() => loadRides(userId, 0, false, currentOpts())}>
              {t('rides.retry', { defaultValue: 'Reintentar' })}
            </button>
          </div>
        )}

        {/* Scheduled rides — pinned above the history (parity con app móvil) */}
        {!loading && !failed && scheduledRides.length > 0 && (
          <section>
            <h2 className="rides-date-header">{t('rides.scheduled_title', { defaultValue: 'Viajes programados' })}</h2>
            <div className="rides-list">
              {scheduledRides.map((ride) => (
                <Link key={ride.id} href={`/rides/${ride.id}`} className="ride-card ride-card--scheduled">
                  <span className="ride-card-header">
                    <span className="ride-card-service-label">{ride.scheduled_at ? formatScheduledAt(ride.scheduled_at, language) : ''}</span>
                    <span className="ride-status-badge ride-status-badge--live">{t('rides.scheduled_badge', { defaultValue: 'Programado' })}</span>
                  </span>
                  <RouteCard plain from={shownAddress(ride.pickup_address)} to={shownAddress(ride.dropoff_address)} />
                  {priceQuestions.has(ride.id) && <span className="ride-card-price-ask">{t('common:schedule.price_ask_list')}</span>}
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Empty — only when there's no history AND no scheduled rides */}
        {!loading && !failed && rides.length === 0 && scheduledRides.length === 0 && (
          <WebEmptyState
            icon="🚗"
            title={filtersOn ? t('rides.empty_filtered_title') : activeTab === 'all'
              ? t('rides.empty_all_title', { defaultValue: 'Sin viajes todavía' })
              : activeTab === 'completed'
                ? t('rides.empty_completed_title', { defaultValue: 'Sin viajes completados' })
                : t('rides.empty_canceled_title', { defaultValue: 'Sin viajes cancelados' })}
            description={filtersOn
              ? t('rides.empty_filters_desc')
              : activeTab === 'all'
                ? t('rides.empty_all_desc', { defaultValue: 'Cuando completes un viaje, aparecerá aquí.' })
                : t('rides.empty_filtered_desc', { defaultValue: 'No hay viajes con este filtro.' })}
            action={filtersOn
              ? { label: t('rides.filter_clear', { defaultValue: 'Limpiar filtros' }), onClick: clearFilters }
              : { label: t('rides.request_ride', { defaultValue: 'Solicitar un viaje' }), href: '/book' }}
          />
        )}

        {/* Ride list grouped by date */}
        {!loading && !failed && rides.length > 0 && (
          <div>
            {dateGroups.map((group) => (
              <section key={group.label}>
                <h2 className="rides-date-header">{group.label}</h2>
                <div className="rides-list">
                  {group.rides.map((ride) => {
                    // A disputed ride was completed and is under review: its
                    // own badge, not the cancelled one.
                    const rowStatus = rideHistoryStatus(ride.status);
                    const statusClass = `ride-status-badge--${rowStatus}`;
                    const statusLabel = rowStatus === 'completed'
                      ? t('rides.status_completed', { defaultValue: 'Completado' })
                      : rowStatus === 'disputed'
                        ? t('rides.status_disputed', { defaultValue: 'En disputa' })
                        : t('rides.status_canceled', { defaultValue: 'Cancelado' });
                    const serviceType: string = ride.service_type ?? '';

                    return (
                      <Link key={ride.id} href={`/rides/${ride.id}`} className="ride-card">
                        <span className="ride-card-header">
                          <span className="ride-card-meta">
                            <span className="ride-vehicle-icon">
                              <img src={getVehicleIcon(serviceType)} alt="" />
                            </span>
                            <span className="ride-card-meta-text">
                              <span className="ride-card-service-label">{SERVICE_LABELS[serviceType] ?? serviceType}</span>
                              {ride.requester_rides_along === false && (
                                <span className="ride-card-guest">{t('guest_ride.guest_ride')}</span>
                              )}
                              <span className="ride-card-time">{formatTime(ride.created_at)}</span>
                            </span>
                          </span>
                          <span className={`ride-status-badge ${statusClass}`}>{statusLabel}</span>
                        </span>

                        <RouteCard plain from={shownAddress(ride.pickup_address)} to={shownAddress(ride.dropoff_address)} />

                        {/* Footer */}
                        <span className="ride-card-footer">
                          {(() => {
                            // TG-123: only a charged ride shows a bold price.
                            const charge = rideCharge(ride);
                            if (charge.kind === 'not_charged') {
                              return <span className="ride-fare-note">{t('common:ride_charge.not_charged')}</span>;
                            }
                            if (charge.kind !== 'charged') {
                              return (
                                <span className="ride-fare-note">
                                  {t(`common:ride_charge.${charge.kind}`)}: {formatCUP(charge.cup)}
                                </span>
                              );
                            }
                            // Tip included. Cash, mixed and corporate in CUP, tricicoin in TRC.
                            return (
                              <span className="ride-fare">
                                {ride.payment_method === 'tricicoin'
                                  ? formatTRC(riderChargedTotalTrc(ride) ?? charge.cup)
                                  : formatCUP(charge.cup)}
                              </span>
                            );
                          })()}
                          <span className="ride-card-footer-right">
                            {ride.estimated_distance_m != null && ride.estimated_distance_m > 0 && (
                              <span className="ride-distance">
                                {(ride.estimated_distance_m / 1000).toFixed(1)} km
                              </span>
                            )}
                            <span className="ride-payment-label">
                              {PAYMENT_LABELS[ride.payment_method] ?? ride.payment_method}
                            </span>
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}

            {/* Load more */}
            {moreFailed && <p role="alert" className="track-error rides-more-failed">{t('rides.error_more')}</p>}
            {hasMore && (
              <button type="button" className="track-btn track-btn--block rides-more" onClick={handleLoadMore} disabled={loadingMore} aria-busy={loadingMore || undefined}>
                {loadingMore ? t('rides.loading', { defaultValue: 'Cargando...' })
                  : moreFailed ? t('rides.retry', { defaultValue: 'Reintentar' })
                  : t('rides.load_more', { defaultValue: 'Cargar más viajes' })}
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
