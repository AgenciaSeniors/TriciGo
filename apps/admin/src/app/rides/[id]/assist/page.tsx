'use client';

/**
 * /rides/[id]/assist — support helps a waiting ride find a driver (00628): send it to a
 * chosen driver, assign it directly, or switch its vehicle type with the rider's consent.
 * A ride that already has a driver gets the active view instead (00660): release it back to
 * search, move it a step forward, or finish and charge it.
 * The ride is re-read every 10 s; the candidates refresh on their own every 20 s.
 */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { MessageCircle, Phone } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import {
  adminService,
  AppError,
  rideAssistService,
  RIDE_ASSIST_UNAVAILABLE,
  type ActiveRideContext,
  type AssistOwner,
  type RideAssistContext,
  type RideOfferStatus,
} from '@tricigo/api';
import type { ServiceTypeConfig } from '@tricigo/types';
import { assistOwnership, formatCUP, riderAssistMessage, waMeLink } from '@tricigo/utils';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';
import { AssistActiveRide } from '@/components/support/AssistActiveRide';
import { AssistCandidates } from '@/components/support/AssistCandidates';
import { assistErrorKey } from '@/components/support/assistErrors';
import { AssistOwnerStrip } from '@/components/support/AssistOwnerStrip';
import { AssistServiceChange } from '@/components/support/AssistServiceChange';
import { AssistFareRaise } from '@/components/support/AssistFareRaise';
import { telLink, waitLabel } from '@/components/support/supportFormat';
import { formatAdminDate } from '@/lib/formatDate';
import { PAYMENT_LABEL, SERVICE_TYPE_LABEL, labelFor } from '@/lib/labels';
import { getStatusLabel } from '@/lib/status-registry';
import { notifySupportRidesChanged } from '@/lib/supportRides';
import { usePanelCan } from '@/lib/usePanelCan';
import { useAdminUser } from '@/lib/useAdminUser';

const CARD = 'rounded-xl border border-line bg-surface-elevated p-6 shadow-sm';
// The statuses with a driver on the ride: the page shows the active view (00660) for them.
const ACTIVE = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];
/** Nothing left to do on the ride. */
const ENDED = ['completed', 'canceled', 'disputed'];
const LINK_BTN =
  'inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-surface-sunken';

// Text -700 on a -500/10 tint (amber -800) passes AA on every admin surface (CLAUDE.md).
const OFFER_CHIP: Record<RideOfferStatus, string> = {
  pending: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  accepted: 'bg-green-500/10 text-green-700 dark:text-green-400',
  rejected: 'bg-red-500/10 text-red-700 dark:text-red-400',
  expired: 'bg-surface-sunken text-ink-muted',
  superseded: 'bg-surface-sunken text-ink-muted',
};

type LoadState = 'loading' | 'ready' | 'unavailable' | 'error';

export default function RideAssistPage() {
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const canAssist = can('rides.act');
  const { id } = useParams<{ id: string }>();
  const { userId } = useAdminUser();
  const [ctx, setCtx] = useState<RideAssistContext | null>(null);
  const [active, setActive] = useState<ActiveRideContext | null>(null);
  // The admin.json key of the server's refusal to show the active view (e.g. self_ride).
  const [activeError, setActiveError] = useState<string | null>(null);
  // The owner from the latest load (see load): never an older read than the context just loaded.
  const [loadedOwner, setLoadedOwner] = useState<AssistOwner | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [state, setState] = useState<LoadState>('loading');
  const [configs, setConfigs] = useState<ServiceTypeConfig[]>([]);
  const [now, setNow] = useState(() => Date.now());

  // Only the latest request may write: the 10 s poll and the reload after each action can
  // overlap, and an older answer arriving last would show the ride as it was before the action.
  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    if (!id) return;
    const seq = ++latestLoad.current;
    try {
      const next = await rideAssistService.getAssistContext(id);
      if (seq !== latestLoad.current) return;
      // A ride with a driver also needs the active view's data. Both answers are shown
      // together, so the first load does not flash the searching layout.
      let nextActive: ActiveRideContext | null = null;
      let nextActiveError: string | null = null;
      let keepActive = false;
      if (ACTIVE.includes(next.ride.status)) {
        try {
          nextActive = await rideAssistService.getActiveContext(id);
        } catch (err) {
          if (err instanceof AppError && err.code === RIDE_ASSIST_UNAVAILABLE) {
            // 00660 not applied: the page shows today's "not searching" notice.
          } else if (err instanceof AppError && err.statusCode === 409) {
            // The server refused (self_ride, ...): say why instead of the active view.
            nextActiveError = assistErrorKey(err);
          } else {
            // Network, timeout: keep what the page shows; the next poll retries.
            keepActive = true;
          }
        }
        if (seq !== latestLoad.current) return;
      }
      setCtx(next);
      // The active context is read after the searching one, so its owner is the later read; when
      // that read failed (keepActive), the page still shows the older active view, and the owner
      // comes from the context just loaded instead.
      setLoadedOwner((nextActive?.owner !== undefined ? nextActive.owner : next.owner) ?? null);
      setFetchedAt(Date.now());
      setState('ready');
      if (!keepActive) {
        setActive(nextActive);
        setActiveError(nextActiveError);
      }
    } catch (err) {
      if (seq !== latestLoad.current) return;
      const code = (err as { code?: unknown } | null)?.code;
      // A failed poll keeps the page as it was; only the first load decides what to show.
      setState((s) => (s === 'ready' ? s : code === RIDE_ASSIST_UNAVAILABLE ? 'unavailable' : 'error'));
    }
  }, [id]);

  useEffect(() => {
    void load();
    const poll = setInterval(load, 10_000);
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  // After an action: re-read the ride here, and the banner of waiting rides above the page.
  const changed = useCallback(() => {
    notifySupportRidesChanged();
    return load();
  }, [load]);

  // The owner as the page last read it (both views carry it; see load for which one wins).
  const owner = loadedOwner;
  const ownership = assistOwnership(owner?.id, userId || null);
  const ownerOpenedAt = owner?.opened_at ?? null;

  // Opening the page counts as the owner opening the ride: the 1-minute handover stops (00683).
  useEffect(() => {
    if (id) void rideAssistService.openAssist(id);
  }, [id]);

  // The ride can be assigned to her while the page is already open (a handover, her shift
  // coming on): the polled context then shows her as the owner and not yet opened.
  // openAssist swallows its errors, so a failed call (flaky mobile data) is retried on
  // every poll (`fetchedAt` changes with each one) until the context shows it opened. No reload is
  // chained after it: the next poll shows opened_at, and chaining one would loop.
  useEffect(() => {
    if (!id || ownership !== 'mine' || ownerOpenedAt) return;
    void rideAssistService.openAssist(id);
  }, [id, ownership, ownerOpenedAt, fetchedAt]);

  useEffect(() => {
    adminService
      .getServiceTypeConfigs()
      .then(setConfigs)
      .catch(() => setConfigs([]));
  }, []);

  const typeName = useCallback((slug: string) => configs.find((c) => c.slug === slug)?.name_es ?? labelFor(t, SERVICE_TYPE_LABEL, slug), [configs, t]);
  const typeOptions = useMemo(
    () => configs.filter((c) => c.is_active).map((c) => ({ slug: c.slug, name: c.name_es })),
    [configs],
  );

  if (state === 'loading') {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-ink-subtle">{t('common.loading')}</p>
      </div>
    );
  }
  if (state !== 'ready' || !ctx) {
    return (
      <div className="max-w-3xl">
        <p className={`${CARD} text-sm text-ink-muted`}>
          {state === 'unavailable' ? t('ride_assist.unavailable') : t('ride_assist.load_error')}
        </p>
      </div>
    );
  }

  const { ride, offers, proposal } = ctx;
  const searching = ride.status === 'searching';
  const waitS = ride.wait_s + Math.max(0, Math.floor((now - fetchedAt) / 1000));
  // The rider does not know ride.code: the text names the trip by its destination.
  const riderMsg = riderAssistMessage(ride.dropoff_address);
  const riderWa = waMeLink(ride.customer_phone, t(riderMsg.key, riderMsg.vars));
  const riderTel = telLink(ride.customer_phone);

  let proposalLine: string | null = null;
  if (proposal) {
    const vars = { type: typeName(proposal.to_service_type), price: formatCUP(proposal.to_fare_cup) };
    const left = Math.floor((new Date(proposal.expires_at).getTime() - now) / 1000);
    if (proposal.status === 'pending') {
      proposalLine =
        left > 0
          ? t('ride_assist.proposal_pending', { ...vars, time: waitLabel(left) })
          : t('ride_assist.proposal_expired', vars);
    } else {
      proposalLine = t(`ride_assist.proposal_${proposal.status}`, vars);
    }
  }

  return (
    <div className="max-w-5xl">
      <AdminBreadcrumb
        items={[
          { label: t('sidebar.rides'), href: '/rides' },
          { label: `#${ride.code}`, href: `/rides/${ride.id}` },
          { label: t('ride_assist.assist_breadcrumb') },
        ]}
      />

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">{t('ride_assist.assist_title', { code: ride.code })}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            {searching && <span>{t('ride_assist.waiting_for', { time: waitLabel(waitS) })}</span>}
            {ctx.help_requested_at && (
              <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-xs font-semibold text-red-700 dark:text-red-400">
                {t('ride_assist.chip_help')}
              </span>
            )}
            {ride.customer_is_test && (
              <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-xs font-semibold text-ink-muted">
                {t('ride_assist.chip_test')}
              </span>
            )}
          </div>
        </div>
        <p className="text-3xl font-bold text-primary-600 dark:text-primary-400">{formatCUP(ride.estimated_fare_cup)}</p>
      </div>

      {(searching || active) && (
        <AssistOwnerStrip
          rideId={ride.id}
          code={ride.code}
          owner={owner}
          ownership={ownership}
          now={now}
          canTake={canAssist}
          onChanged={changed}
        />
      )}

      {!searching && !active && (
        <div className="mb-6 rounded-xl bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-400">
          {activeError
            ? t(activeError)
            : t(ENDED.includes(ride.status) ? 'ride_assist.ride_ended' : 'ride_assist.not_searching', {
                status: getStatusLabel('ride', ride.status, t),
              })}{' '}
          <Link href={`/rides/${ride.id}`} className="font-semibold underline">
            {t('ride_assist.see_ride')}
          </Link>
        </div>
      )}

      {active && (
        <AssistActiveRide ctx={active} now={now} onChanged={changed} allowed={canAssist} disabled={ownership === 'other'} />
      )}

      {!active && (
        <>
          <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2">
            <section className={CARD}>
              <h2 className="mb-4 text-lg font-bold">{t('ride_assist.ride_card')}</h2>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-ink-muted">{t('ride_assist.origin')}</dt>
                  <dd className="font-medium text-ink">{ride.pickup_address}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">{t('ride_assist.destination')}</dt>
                  <dd className="font-medium text-ink">{ride.dropoff_address}</dd>
                </div>
                <div className="flex flex-wrap gap-6">
                  <div>
                    <dt className="text-ink-muted">{t('ride_assist.service')}</dt>
                    <dd className="font-medium text-ink">{typeName(ride.service_type)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">{t('ride_assist.passengers')}</dt>
                    <dd className="font-medium text-ink">{ride.passenger_count}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">{t('ride_assist.payment')}</dt>
                    <dd className="font-medium text-ink">
                      {labelFor(t, PAYMENT_LABEL, ride.payment_method)}
                    </dd>
                  </div>
                </div>
              </dl>
            </section>

            <section className={CARD}>
              <h2 className="mb-4 text-lg font-bold">{t('ride_assist.rider')}</h2>
              <p className="text-sm font-medium text-ink">{ride.customer_name}</p>
              <p className="text-sm text-ink-muted">{ride.customer_phone ?? '—'}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {riderWa && (
                  <a href={riderWa} target="_blank" rel="noopener noreferrer" className={LINK_BTN}>
                    <MessageCircle className="h-4 w-4" />
                    {t('ride_assist.whatsapp')}
                  </a>
                )}
                {riderTel && (
                  <a href={riderTel} className={LINK_BTN}>
                    <Phone className="h-4 w-4" />
                    {t('ride_assist.call')}
                  </a>
                )}
              </div>
            </section>
          </div>

          <AssistFareRaise key={`${ride.id}:${ride.service_type}`} rideId={ride.id} fareCup={ride.estimated_fare_cup} className={`${CARD} mb-6`} />

          <section className={`${CARD} mb-6`}>
            <h2 className="mb-4 text-lg font-bold">{t('ride_assist.offers_card')}</h2>
            {offers.length === 0 ? (
              <p className="text-sm text-ink-muted">{t('ride_assist.offers_empty')}</p>
            ) : (
              <ul className="divide-y divide-line">
                {offers.map((o) => {
                  const left = Math.floor((new Date(o.expires_at).getTime() - now) / 1000);
                  const live = o.status === 'pending' && left > 0;
                  const shown: RideOfferStatus = o.status === 'pending' && !live ? 'expired' : o.status;
                  return (
                    <li key={o.driver_profile_id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                      <span className="font-medium text-ink">{o.driver_name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${OFFER_CHIP[shown]}`}>
                        {t(`ride_assist.offer_status_${shown}`)}
                      </span>
                      {live && <span className="text-ink-muted">{t('ride_assist.expires_in', { time: waitLabel(left) })}</span>}
                      <span className="ml-auto text-xs text-ink-subtle">
                        {t('ride_assist.offer_sent_at', { time: formatAdminDate(o.last_sent_at ?? o.offered_at) })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {searching && (
            <>
              <AssistCandidates
                rideId={ride.id}
                rideServiceType={ride.service_type}
                pickupAddress={ride.pickup_address}
                rideIsTest={ride.customer_is_test}
                // The server's rule: ride_mode 'cargo', or the legacy mensajeria slug.
                rideIsDelivery={ride.ride_mode === 'cargo' || ride.service_type === 'mensajeria'}
                // A bicycle takes no passengers: support does not see bicycles on a ride (TG-4).
                typeOptions={ride.ride_mode === 'cargo' ? typeOptions : typeOptions.filter((o) => o.slug !== 'bicicleta_envio')}
                onChanged={changed}
                allowed={canAssist}
                disabled={ownership === 'other'}
                scheduledFor={ride.scheduled_at && Date.parse(ride.scheduled_at) > now ? ride.scheduled_at : null}
              />
              {canAssist && (
                <AssistServiceChange
                  ride={ride}
                  configs={configs}
                  proposalLine={proposalLine}
                  onChanged={changed}
                  disabled={ownership === 'other'}
                />
              )}
              {!canAssist && proposalLine && (
                <p className="mb-6 rounded-lg bg-surface-sunken px-3 py-2 text-sm text-ink">{proposalLine}</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
