/**
 * The ride's money for the driver, with the same three figures and the same
 * names on every screen, from the offer to the close (TG-109): "Cobras en
 * efectivo", "Comisión" and "Te quedan". Before the server charges the ride
 * every figure is an estimate and carries "~".
 *
 * `lead` makes one figure big (the offer leads with what stays, the close with
 * the cash to collect); the other two sit below it. Without it the three sit
 * side by side. The notes say where the money goes for this payment method.
 *
 * `tone` follows the screen: the trip screens are dark (the map), the trip
 * history is light.
 */
import React from 'react';
import { View, Text as RNText } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { midnightEmber } from '@tricigo/theme';
import {
  driverPaymentView,
  type DriverPaymentInput,
  type DriverPaymentView,
} from '@/utils/driverPayment';

type Figure = 'cash' | 'commission' | 'net';

interface DriverPaymentLineProps {
  ride: DriverPaymentInput;
  commissionRate: number | null | undefined;
  /** Which figure is big: what stays ('net'), the cash ('cash'), or the cash when there is any ('auto'). */
  lead?: 'net' | 'cash' | 'auto';
  /** Show the notes under the figures (where the money goes, the tip, the estimate). The promo
   *  cover always shows: without it the three figures do not add up. */
  notes?: boolean;
  /** 'compact' keeps the lead figure smaller, for the trip sheet. */
  size?: 'hero' | 'compact';
  /** 'light' for a white screen (the trip history); the trip screens are dark. */
  tone?: 'dark' | 'light';
  /**
   * Only the figures the server confirmed, for a past trip: a commission no final snapshot holds,
   * or a discount cover the ledger did not answer, is left out instead of shown with "~" (the rule
   * of the trip detail, TG332-R1-01).
   */
  confirmedOnly?: boolean;
  testID?: string;
}

/**
 * Colors per tone. On white, the warm gold of the dark screens reads at under
 * 2:1, so the lead figure goes in the dark orange (5.6:1) and the labels in the
 * secondary slate (7.6:1): the light tertiary is under AA for small text.
 */
const TONES = {
  dark: {
    label: midnightEmber.map.text.tertiary,
    value: midnightEmber.map.text.primary,
    lead: midnightEmber.accent.warm,
    note: midnightEmber.map.text.secondary,
  },
  light: {
    label: midnightEmber.screen.text.secondary,
    value: midnightEmber.screen.text.primary,
    lead: midnightEmber.accent[700],
    note: midnightEmber.screen.text.secondary,
  },
} as const;

/** Credit-only rides speak TriciCoin; anything with cash speaks CUP (1 TriciCoin = 1 CUP). */
function inCredit(view: DriverPaymentView): boolean {
  return view.kind === 'tricicoin' || view.kind === 'corporate';
}

export function DriverPaymentLine({
  ride,
  commissionRate,
  lead,
  notes = true,
  size = 'hero',
  tone = 'dark',
  confirmedOnly = false,
  testID = 'driver-payment-line',
}: DriverPaymentLineProps) {
  const { t } = useTranslation('driver');
  const colors = TONES[tone];
  const view = driverPaymentView(ride, commissionRate);
  if (!view) return null;

  const format = (figure: Figure, amount: number) =>
    figure !== 'cash' && inCredit(view) ? formatTRC(amount) : formatCUP(amount);
  const amountOf: Record<Figure, number> = {
    cash: view.cashCup,
    commission: view.commissionCup,
    net: view.netCup,
  };
  // The cash is exact once charged. Before, it is an estimate, also at 0: a short balance (00637)
  // or an unanswered "Ya terminé" (00697) turns a TriciCoin ride into cash, and the wait charged
  // at the close adds cash even to a ride a discount left at 0. A company never pays in cash, so
  // its 0 is exact. The commission and what stays are exact only with the commission the server
  // charged (before the close the wait can add to a 0 too). What stays is also an estimate while
  // the discount cover is recomputed and not read from the ledger: the server uses the rate it
  // snapshotted when the ride was created, and its cover block can fail without failing the ride.
  const commissionApprox = (amount: number) => !view.commissionExact && (amount > 0 || !view.fixed);
  const isApprox = (figure: Figure) => {
    if (figure === 'cash') return !view.fixed && view.kind !== 'corporate';
    if (figure === 'commission') return commissionApprox(view.commissionCup);
    return commissionApprox(view.netCup) || (view.promoCup > 0 && !view.coverExact);
  };
  const shown = (figure: Figure) => `${isApprox(figure) ? '~' : ''}${format(figure, amountOf[figure])}`;
  const spoken = (figure: Figure) => isApprox(figure)
    ? t('trip_payment.approx_spoken', { amount: format(figure, amountOf[figure]), defaultValue: 'unos {{amount}}' })
    : format(figure, amountOf[figure]);
  const labels: Record<Figure, string> = {
    cash: t('trip_payment.cash', { defaultValue: 'Cobras en efectivo' }),
    commission: t('trip_payment.commission', { defaultValue: 'Comisión' }),
    net: t('trip_payment.net', { defaultValue: 'Te quedan' }),
  };

  const all: Figure[] = ['cash', 'commission', 'net'];
  const order = confirmedOnly ? all.filter((f) => !isApprox(f)) : all;
  if (order.length === 0) return null;
  const wanted: Figure | null = lead === 'auto'
    ? (view.cashCup > 0 ? 'cash' : 'net')
    : lead ?? null;
  const leadFigure = wanted && !order.includes(wanted) ? (order[0] ?? null) : wanted;
  const rest = leadFigure ? order.filter((f) => f !== leadFigure) : order;

  const noteLines: string[] = [];
  if (notes) {
    if (view.kind === 'cash') {
      noteLines.push(t('trip_payment.note_cash', { defaultValue: 'La comisión sale de tu crédito TriciCoin.' }));
    } else if (view.kind === 'tricicoin') {
      noteLines.push(view.fixed
        ? t('trip_payment.note_tricicoin_closed', { defaultValue: 'Pagó con su saldo TriciCoin: no le cobres.' })
        : t('trip_payment.note_tricicoin', { defaultValue: 'Paga con su saldo TriciCoin: no le cobres. Si no le alcanza, al finalizar te decimos cuánto cobrar en efectivo.' }));
    } else if (view.kind === 'mixed') {
      const wallet = `${view.fixed ? '' : '~'}${formatTRC(view.walletCup)}`;
      noteLines.push(view.fixed
        ? t('trip_payment.note_mixed_closed', { amount: wallet, defaultValue: 'El resto, {{amount}}, lo pagó con su saldo.' })
        : t('trip_payment.note_mixed', { amount: wallet, defaultValue: 'El resto, {{amount}}, lo paga con su saldo.' }));
    } else {
      noteLines.push(t('trip_payment.note_corporate', { defaultValue: 'Paga la empresa: no le cobres.' }));
    }
    if (view.tipCup > 0 && order.includes('net')) {
      noteLines.push(t('trip_payment.note_tip', { amount: formatTRC(view.tipCup), defaultValue: 'Incluye una propina de {{amount}}.' }));
    }
    if (!view.fixed && view.phase === 'arrived') {
      noteLines.push(t('trip_payment.note_estimate', { defaultValue: 'Aproximado: el monto final sale al finalizar y puede sumar la espera.' }));
    }
  }
  if (view.promoCup > 0 && order.includes('net')) {
    noteLines.push(t('trip_payment.note_promo', {
      amount: `${view.coverExact ? '' : '~'}${formatTRC(view.promoCup)}`,
      defaultValue: 'Incluye {{amount}} que TriciGo pone por el descuento del pasajero.',
    }));
  }

  // The label replaces what is inside for a screen reader, so it carries the notes too ("no le cobres").
  const a11y = [...order.map((f) => `${labels[f]}: ${spoken(f)}`), ...noteLines.map((l) => l.replace(/\.$/, ''))].join('. ');

  const cell = (figure: Figure) => (
    <View key={figure} style={{ flex: 1, minWidth: 0 }} testID={`driver-payment-${figure}`}>
      <Text variant="caption" style={{ color: colors.label }}>
        {labels[figure]}
      </Text>
      <Text
        variant="bodySmall"
        style={{ color: colors.value, fontWeight: '700' }}
      >
        {shown(figure)}
      </Text>
    </View>
  );

  return (
    <View testID={testID} accessible accessibilityLabel={a11y} style={{ marginBottom: 12 }}>
      {leadFigure && (
        <View testID={`driver-payment-${leadFigure}`} style={{ marginBottom: 8 }}>
          <RNText
            style={{ ...midnightEmber.text.meta, color: colors.label, marginBottom: 4 }}
          >
            {labels[leadFigure].toUpperCase()}
          </RNText>
          <RNText style={{
            ...midnightEmber.text.hero,
            ...(size === 'compact' ? { fontSize: 24, lineHeight: 28 } : null),
            color: colors.lead,
          }}>
            {shown(leadFigure)}
          </RNText>
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {rest.map(cell)}
      </View>
      {noteLines.map((line) => (
        <Text
          key={line}
          variant="caption"
          style={{ color: colors.note, marginTop: 6 }}
        >
          {line}
        </Text>
      ))}
    </View>
  );
}
