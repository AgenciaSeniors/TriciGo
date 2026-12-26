'use client';

import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { Sparkline } from './Sparkline';

type Tone = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info';
type Variant = 'hero' | 'default';

type Props = {
  label: string;
  value: string;
  /** Small suffix/unit shown next to the number, e.g. "CUP" or "min" */
  unit?: string;
  variant?: Variant;
  tone?: Tone;
  icon?: LucideIcon;
  /** Hint shown under the value, e.g. "vs. ayer", "últimos 7 días" */
  hint?: string;
  /** The list that explains the number: the whole card links to it. */
  href?: string;
  /** Delta percentage; positive = up, negative = down, null = unknown, 0 = flat. Left out: no badge. */
  delta?: number | null;
  /**
   * How the delta is printed: a relative change ('percent', "+12.5%") or a
   * difference between two percentages ('points', "+3.2 pp"). Default 'percent'.
   */
  deltaUnit?: 'percent' | 'points';
  /** A rise is bad news (e.g. % of requests with no driver): up turns red, down green. */
  deltaInverse?: boolean;
  /** Series used for sparkline */
  trend?: number[];
  loading?: boolean;
  className?: string;
};

const TONE_ACCENTS: Record<Tone, { text: string; ring: string; spark: string; fill: string }> = {
  default: {
    text: 'text-ink',
    ring: 'ring-line',
    spark: 'text-ink-muted',
    fill: 'rgb(var(--ink-muted) / 0.16)',
  },
  primary: {
    text: 'text-primary-600 dark:text-primary-400',
    ring: 'ring-primary-500/20',
    spark: 'text-primary-500',
    fill: 'rgb(255 77 0 / 0.18)',
  },
  success: {
    text: 'text-emerald-600 dark:text-emerald-400',
    ring: 'ring-emerald-500/20',
    spark: 'text-emerald-500',
    fill: 'rgb(16 185 129 / 0.18)',
  },
  warning: {
    text: 'text-amber-700 dark:text-amber-400',
    ring: 'ring-amber-500/20',
    spark: 'text-amber-500',
    fill: 'rgb(245 158 11 / 0.18)',
  },
  danger: {
    text: 'text-red-600 dark:text-red-400',
    ring: 'ring-red-500/20',
    spark: 'text-red-500',
    fill: 'rgb(239 68 68 / 0.18)',
  },
  info: {
    text: 'text-sky-600 dark:text-sky-400',
    ring: 'ring-sky-500/20',
    spark: 'text-sky-500',
    fill: 'rgb(14 165 233 / 0.18)',
  },
};

const BADGE = 'inline-flex max-w-full items-center gap-[4px] rounded-full px-[8px] py-0.5 font-mono text-[0.625rem]';

/** Cards of figures, up to five in a row and two on a phone: one when the text is enlarged. */
export const KPI_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(8.5rem,18%)),1fr))] gap-3';

/**
 * The size of the figure: the design's, or the largest that still fits the card on one line. A
 * column of a phone, or enlarged text, cut «2,501,934» at the card's edge (TG-15). The italic
 * figures are about half as wide as they are high; words («No disponible») are not wider.
 */
function figureSize(value: string, designRem: number): string {
  return `min(${designRem}rem, ${(100 / Math.max(value.length * 0.5, 1)).toFixed(1)}cqi)`;
}

function DeltaBadge({
  delta,
  unit = 'percent',
  inverse = false,
}: {
  delta: number | null;
  unit?: 'percent' | 'points';
  inverse?: boolean;
}) {
  if (delta === null) {
    return (
      <span className={`${BADGE} bg-surface-sunken text-ink-subtle`}>
        <Minus className="h-[12px] w-[12px] shrink-0" aria-hidden="true" />
        <span>—</span>
      </span>
    );
  }
  const up = delta > 0;
  const down = delta < 0;
  const flat = delta === 0;
  const Icon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  const good = inverse ? down : up;
  const bad = inverse ? up : down;
  const classes = good
    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
    : bad
      ? 'bg-red-500/10 text-red-700 dark:text-red-400'
      : 'bg-surface-sunken text-ink-subtle';
  const suffix = unit === 'points' ? ' pp' : '%';
  return (
    <span className={`${BADGE} ${classes}`}>
      <Icon className="h-[12px] w-[12px] shrink-0" aria-hidden="true" />
      <span data-tabular>
        {flat ? `0${suffix}` : `${up ? '+' : ''}${delta.toFixed(1)}${suffix}`}
      </span>
    </span>
  );
}

export function KpiCard({
  label,
  value,
  unit,
  variant = 'default',
  tone = 'default',
  icon: Icon,
  hint,
  href,
  delta,
  deltaUnit,
  deltaInverse,
  trend,
  loading,
  className = '',
}: Props) {
  const t = TONE_ACCENTS[tone];
  const isHero = variant === 'hero';

  const body = (
    <div
      className={`
        admin-card relative overflow-hidden [container-type:inline-size]
        ${href ? 'h-full transition-colors hover:border-line-strong' : className}
      `}
    >
      {/* Tone wash */}
      {tone !== 'default' && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -right-8 -top-12 h-32 w-32 rounded-full blur-3xl opacity-70 ${t.ring}`}
          style={{ background: t.fill }}
        />
      )}

      {/* The margin is a tenth of a narrow card: with enlarged text, a rem margin left no room (TG-15). */}
      <div className={`relative flex h-full flex-col gap-4 ${isHero ? 'p-[clamp(10px,10cqi,1.75rem)]' : 'p-[clamp(10px,10cqi,1.25rem)]'}`}>
        <div className="relative flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {Icon && (
              <span className={`flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-xl bg-surface-sunken ${t.text}`}>
                <Icon className="h-[16px] w-[16px]" strokeWidth={2} aria-hidden="true" />
              </span>
            )}
            {/* Grows with the text while «COMPLETADOS» still fits the card on one line; never under 11 px. */}
            <p className="min-w-0 break-words text-[max(11px,min(0.6875rem,8.6cqi))] font-medium uppercase tracking-[0.14em] text-ink-muted">{label}</p>
          </div>
          {delta !== undefined && <DeltaBadge delta={delta} unit={deltaUnit} inverse={deltaInverse} />}
        </div>

        <div className="relative flex flex-wrap items-end justify-between gap-x-4 gap-y-2 [container-type:inline-size]">
          <div className="flex max-w-full flex-wrap items-baseline gap-x-1.5">
            {loading ? (
              <span className={`inline-block ${isHero ? 'h-16 w-36' : 'h-10 w-20'} animate-pulse rounded-lg bg-surface-sunken`} />
            ) : (
              <>
                <span
                  // «—» and «No disponible» are not figures: without the colour, which small words cannot read in.
                  className={`font-editorial italic tabular leading-none ${/\d/.test(value) ? t.text : 'text-ink-muted'}`}
                  style={{ fontSize: figureSize(value, isHero ? 4.75 : 2.75) }}
                  data-tabular
                >
                  {value}
                </span>
                {unit && (
                  <span className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-ink-subtle">
                    {unit}
                  </span>
                )}
              </>
            )}
          </div>

          {trend && trend.length > 1 && !loading && (
            <Sparkline
              data={trend}
              width={isHero ? 160 : 96}
              height={isHero ? 48 : 32}
              strokeWidth={1.75}
              className={t.spark}
              fill={t.fill}
            />
          )}
        </div>

        {hint && !loading && (
          <p className="relative text-[0.6875rem] text-ink-muted [overflow-wrap:anywhere]">{hint}</p>
        )}
      </div>
    </div>
  );

  if (!href) return body;
  return (
    <Link
      href={href}
      className={`block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${className}`}
    >
      {body}
    </Link>
  );
}
