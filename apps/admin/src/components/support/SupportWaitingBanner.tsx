/**
 * SupportWaitingBanner — rides waiting for support, on every page (mounted in AdminShell).
 * Red when a rider asked for help, amber otherwise. Each row opens /rides/[id]/assist.
 * When the list cannot be loaded for a while, a neutral strip says so: an empty banner must
 * not pass for "no ride is waiting".
 */
'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, LifeBuoy, VolumeX } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import type { SupportWaitingRide } from '@tricigo/api';
import { assistOwnership, formatCUP } from '@tricigo/utils';
import { useSupportWaitingRides } from '@/hooks/useSupportWaitingRides';
import { chimeReady, unlockChime } from '@/lib/chime';
import { rideTypeLabel } from '@/lib/rideType';
import { waitLabel } from './supportFormat';

/** How many rides are listed, unless more people than that asked for help: those are all listed. */
const LISTED = 5;

const CHIP = 'max-w-full rounded-xl px-2 py-0.5 text-[0.65625rem] [overflow-wrap:anywhere]';

/**
 * Who has the ride, from the viewer's side: "Tuyo", "Lo atiende {{name}}" ("{{name}} (fuera de
 * turno)" when the owner switched off) or "Sin asignar". The banner is always red or amber, so the
 * chips are tuned for white text on it in both themes.
 */
function OwnerChip({ ride, viewerId }: { ride: SupportWaitingRide; viewerId: string | null }) {
  const { t } = useTranslation('admin');
  const who = assistOwnership(ride.owner_id, viewerId);
  // A long name takes two lines: on one it ran past the edge of a phone (TG-15).
  const base = `${CHIP} font-semibold`;
  if (who === 'mine') {
    return (
      // eslint-disable-next-line tricigo/require-dark-variant -- white chip on a banner that is always red or amber, in both themes
      <span className={`${base} bg-white uppercase text-neutral-900`}>
        {t('ride_assist.chip_owner_mine', { defaultValue: 'Tuyo' })}
      </span>
    );
  }
  if (who === 'other') {
    const name = ride.owner_name?.trim() || '—';
    return (
      <span className={`${base} bg-black/25`}>
        {ride.owner_on_shift === false
          ? t('ride_assist.chip_owner_off_shift', { name, defaultValue: '{{name}} (fuera de turno)' })
          : t('ride_assist.chip_owner_other', { name, defaultValue: 'Lo atiende {{name}}' })}
      </span>
    );
  }
  return (
    <span className={`${base} border border-white/70`}>
      {t('ride_assist.chip_owner_none', { defaultValue: 'Sin asignar' })}
    </span>
  );
}

export function SupportWaitingBanner() {
  const { t } = useTranslation('admin');
  const { rides, loadFailed, viewerId } = useSupportWaitingRides();
  const [soundOn, setSoundOn] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);

  // A ride that enters the list, or that just asked for help, is at the top of it: a list left
  // scrolled down would hide it.
  const seen = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const keys = rides.map((r) => `${r.ride_id}:${r.help_requested_at ? 'help' : ''}`);
    if (keys.some((key) => !seen.current.has(key))) bannerRef.current?.scrollTo?.({ top: 0 });
    seen.current = new Set(keys);
  }, [rides]);

  // Any click on the panel unlocks the audio the browser keeps locked until then.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unlock = () => {
      unlockChime();
      clearTimeout(timer);
      timer = setTimeout(() => setSoundOn(chimeReady()), 100);
    };
    window.addEventListener('pointerdown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      clearTimeout(timer);
    };
  }, []);

  const failNotice = loadFailed ? (
    <div role="status" aria-live="polite" className="shrink-0 border-b border-line bg-surface px-4 py-1.5 lg:px-6">
      <p className="mx-auto w-full max-w-[1600px] text-xs text-ink-muted">
        {t('ride_assist.banner_unavailable', {
          defaultValue: 'Los avisos de viajes sin conductor no se pudieron cargar. Recarga la página.',
        })}
      </p>
    </div>
  ) : null;

  if (rides.length === 0) return failNotice;
  // Who asked for help goes first, whoever attends the ride: on a phone only the first ones are in view.
  const asking = rides.filter((r) => r.help_requested_at);
  const help = asking.length > 0;
  const waiting = rides.filter((r) => !r.help_requested_at);
  const shown = [...asking, ...waiting.slice(0, Math.max(0, LISTED - asking.length))];

  return (
    <>
      {/* Polite, not an alert: the banner re-renders on every 15 s poll. */}
      <div
        role="status"
        aria-live="polite"
        ref={bannerRef}
        // On a phone several rides filled the whole screen and left no page under them: the banner
        // scrolls. The scroll margin keeps a ride reached with Tab out from under the title.
        className={`max-h-[42dvh] shrink-0 scroll-pt-20 overflow-y-auto overflow-x-hidden border-b px-4 text-white [container-type:inline-size] lg:px-6 ${help ? 'border-red-800 bg-red-700' : 'border-amber-800 bg-amber-700'}`}
      >
        <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-x-3 pb-2.5 lg:flex-row lg:flex-wrap lg:items-center">
          {/* The title stays: it says how many there are. Not with large text on a phone, nor on one
              lying down: there it would take the banner and leave no room for the rides. */}
          <div className={`z-10 flex items-center gap-2 pb-1.5 pt-2.5 top-0 [@media(min-height:560px)]:[@container(min-width:20rem)]:sticky ${help ? 'bg-red-700' : 'bg-amber-700'}`}>
            <LifeBuoy className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />
            <p className="min-w-0 flex-1 font-display text-[0.8125rem] font-bold uppercase tracking-wide [overflow-wrap:anywhere]">
              {[
                help && (asking.length === 1
                  ? t('ride_assist.banner_help', { defaultValue: 'Un pasajero pidió ayuda' })
                  : t('ride_assist.banner_help_many', { n: asking.length })),
                // Every ride asked for help: the second number would be the first one again.
                rides.length > 1
                  ? asking.length < rides.length && t('ride_assist.banner_title_many', { count: rides.length, defaultValue: '{{count}} viajes esperando conductor' })
                  : !help && t('ride_assist.banner_title_single', { defaultValue: '1 viaje esperando conductor' }),
              ].filter(Boolean).join(' · ')}
            </p>
          </div>
          {!soundOn && (
            // On a phone it goes after the rides, which are what the person has to see.
            <span className="order-last mt-1.5 inline-flex items-center gap-1 px-2 text-[0.71875rem] text-white lg:order-none lg:mt-0 lg:px-0">
              <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {t('ride_assist.banner_sound_off', { defaultValue: 'Haz clic en cualquier parte del panel para activar el sonido de las alertas.' })}
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-1.5 lg:basis-full">
            {/* The wait times change on every poll: only the title line above is announced. */}
            <ul aria-live="off" className="flex flex-col gap-1">
              {shown.map((r) => (
                <li key={r.ride_id}>
                  <Link
                    href={`/rides/${r.ride_id}/assist`}
                    className="group flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-1 text-[0.78125rem] transition-colors hover:bg-black/15 focus-visible:-outline-offset-2 focus-visible:outline-white lg:min-h-0"
                  >
                    {/* What to do stays at the right of the ride, whatever the ride's data takes. */}
                    <span className="flex min-w-0 flex-[1_1_12rem] flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="min-w-0 font-mono font-semibold [overflow-wrap:anywhere]">#{r.code}</span>
                      {/* The vehicle decides which drivers support calls: it goes first, in words. */}
                      <span className="font-bold uppercase">{rideTypeLabel(t, r.service_type)}</span>
                      <span className="tabular-nums">{waitLabel(r.wait_s)}</span>
                      <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere] lg:line-clamp-1">{r.pickup_address} → {r.dropoff_address}</span>
                      <span className="whitespace-nowrap">{formatCUP(r.estimated_fare_cup)}</span>
                      {r.help_requested_at && (
                        // eslint-disable-next-line tricigo/require-dark-variant -- white chip on a banner that is always red, in both themes
                        <span className={`${CHIP} bg-white font-semibold uppercase text-red-700`}>
                          {t('ride_assist.chip_help', { defaultValue: 'Pidió ayuda' })}
                        </span>
                      )}
                      <OwnerChip ride={r} viewerId={viewerId} />
                      {r.is_test && (
                        <span className={`${CHIP} bg-black/20 font-semibold uppercase`}>
                          {t('ride_assist.chip_test', { defaultValue: 'Prueba' })}
                        </span>
                      )}
                      {r.pending_offers > 0 && (
                        <span className="text-[0.6875rem] text-white">
                          {t('ride_assist.chip_offers', {
                            count: r.pending_offers,
                            defaultValue_one: '{{count}} oferta activa',
                            defaultValue_other: '{{count}} ofertas activas',
                          })}
                        </span>
                      )}
                    </span>
                    <span className="ml-auto inline-flex items-center gap-1 text-[0.6875rem] font-semibold uppercase">
                      {t('ride_assist.banner_assist', { defaultValue: 'Asistir' })}
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {rides.length > shown.length && (
              <p className="px-2 text-[0.71875rem] text-white">
                {t('ride_assist.banner_more', {
                  count: rides.length - shown.length,
                  defaultValue_one: 'y {{count}} más',
                  defaultValue_other: 'y {{count}} más',
                })}
              </p>
            )}
          </div>
        </div>
      </div>
      {failNotice}
    </>
  );
}
