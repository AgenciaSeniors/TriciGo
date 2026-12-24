/**
 * SosAlertBanner — sticky critical-alert banner for the admin dashboard.
 *
 * Rendered at the very top of the dashboard when any SOS incident is
 * currently open. One click takes the admin to the filtered incidents
 * list. Silent when there are no open SOS — no empty state, no clutter.
 *
 * Reference: I2 from ride-flow review.
 */
'use client';

import Link from 'next/link';
import { ArrowRight, Siren } from 'lucide-react';
import { useSosAlerts } from '@/hooks/useSosAlerts';

export function SosAlertBanner() {
  const { alerts, count } = useSosAlerts();

  if (count === 0) return null;

  const latest = alerts[0]!;
  const href = count === 1 && latest
    ? `/incidents/${latest.id}`
    : '/incidents?status=open';

  return (
    <Link
      href={href}
      className="group relative flex flex-wrap items-center gap-3 overflow-hidden rounded-2xl border border-red-800 bg-gradient-to-r from-red-700 to-red-600 p-4 text-white shadow-lg transition-transform hover:scale-[1.005] sm:flex-nowrap"
    >
      {/* Pulsing ring around icon */}
      <span className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center">
        {/* eslint-disable-next-line tricigo/require-dark-variant -- translucent white on a permanently-red alert banner */}
        <span className="absolute inset-0 animate-ping rounded-full bg-white/40" aria-hidden="true" />
        {/* eslint-disable-next-line tricigo/require-dark-variant -- translucent white on a permanently-red alert banner */}
        <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-white/20">
          <Siren className="h-5 w-5" strokeWidth={2.2} />
        </span>
      </span>

      {/* The alert is the text, not the link: with the role on the <a> it was no longer read as a link. */}
      <div role="alert" className="min-w-0 flex-[1_1_12rem] [overflow-wrap:anywhere]">
        <p className="font-display text-[0.9375rem] font-bold uppercase leading-tight tracking-wide">
          {count === 1 ? 'SOS activo' : `${count} alertas SOS activas`}
        </p>
        <p className="mt-0.5 line-clamp-3 text-[0.8125rem] sm:line-clamp-2">
          {count === 1
            ? latest.description || 'Incidente crítico abierto. Requiere revisión inmediata.'
            : 'Múltiples pasajeros han activado el botón de emergencia.'}
        </p>
      </div>

      <span className="ml-auto flex items-center gap-1 rounded-full bg-black/25 px-3 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider transition-colors group-hover:bg-black/40">
        Ver {count === 1 ? 'detalle' : 'lista'}
        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
      </span>
    </Link>
  );
}
