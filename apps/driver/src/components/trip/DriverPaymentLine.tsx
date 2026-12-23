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
import { View, Text as RNText, useWindowDimensions } from 'react-native';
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
  /** The trip is over (the history): the cash figure says "Cobraste", in the past tense. */
  past?: boolean;
  /**
   * 'pinned' for the footer of the trip panel, above the step action: as short as it can be, with no
   * notes but what TriciGo adds for a discount. 'pinned-min', when that does not fit: only the big
   * figure (the cash to collect, at the destination), or the three without the note. 'notes' is what
   * 'pinned' leaves out, for the panel's content.
   */
  part?: 'all' | 'pinned' | 'pinned-min' | 'notes';
  testID?: string;
}

/**
 * Colors per tone. On white, the warm gold of the dark screens reads at under
 * 2:1, so the lead figure goes in the dark orange (5.6:1) and the labels in the
 * secondary slate (7.6:1): the light tertiary is under AA for small text.
 */
const TONES = {
  dark: {
    // The tertiary gray is 3.9:1 on the raised navy; the secondary is 9:1.
    label: midnightEmber.map.text.secondary,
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

/**
 * Large text (TG-109). The big figure is already the largest text on the screen, so it stops
 * growing where "~12,210 CUP" still fits on one line of the offer card (218 dp inside at 320 dp,
 * 258 at 360): in two lines it pushed the rest off a small phone. A small figure keeps the width
 * of "~2,600 CUP", so its name and amount stay whole and the next one takes the row below.
 */
const leadMaxScale = (windowWidth: number) => (windowWidth < 360 ? 1.1 : 1.3);
const FIGURE_MIN_W = 78;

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
  past = false,
  part = 'all',
  testID = part === 'notes' ? 'driver-payment-notes' : 'driver-payment-line',
}: DriverPaymentLineProps) {
  const { t } = useTranslation('driver');
  const { width: windowWidth, fontScale } = useWindowDimensions();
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
    cash: past
      ? t('trip_payment.cash_past', { defaultValue: 'Cobraste en efectivo' })
      : t('trip_payment.cash', { defaultValue: 'Cobras en efectivo' }),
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

  const pinned = part === 'pinned' || part === 'pinned-min';
  const noteLines: string[] = [];
  if (notes && !pinned) {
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
  if (view.promoCup > 0 && order.includes('net') && part !== 'notes' && part !== 'pinned-min') {
    const amount = `${view.coverExact ? '' : '~'}${formatTRC(view.promoCup)}`;
    noteLines.push(part === 'pinned'
      ? t('trip_payment.note_promo_short', { amount, defaultValue: 'Incluye {{amount}} de aporte de TriciGo.' })
      : t('trip_payment.note_promo', {
        amount,
        defaultValue: 'Incluye {{amount}} de aporte de TriciGo por el descuento del pasajero.',
      }));
  }

  // The label replaces what is inside for a screen reader, so it carries the notes too ("no le cobres").
  const said = part === 'notes' ? [] : part === 'pinned-min' && leadFigure ? [leadFigure] : order;
  const a11y = [...said.map((f) => `${labels[f]}: ${spoken(f)}`), ...noteLines.map((l) => l.replace(/\.$/, ''))].join('. ');

  const cell = (figure: Figure) => (
    // Pinned, each figure takes the width it needs: at 320 dp three equal thirds cut the names in two.
    <View key={figure} style={pinned ? { flexShrink: 1 } : { flex: 1, minWidth: fontScale > 1 ? FIGURE_MIN_W * Math.min(fontScale, 2) : 0 }} testID={`driver-payment-${figure}`}>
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

  if (part === 'notes') {
    if (noteLines.length === 0) return null;
    return (
      <View testID={testID} accessible accessibilityLabel={a11y} style={{ marginBottom: 12, gap: 6 }}>
        {noteLines.map((line) => (
          <Text key={line} variant="caption" style={{ color: colors.note }}>{line}</Text>
        ))}
      </View>
    );
  }

  if (pinned) {
    return (
      <View testID={testID} accessible accessibilityLabel={a11y} style={{ paddingBottom: 8, gap: 4 }}>
        {leadFigure && (
          <View
            testID={`driver-payment-${leadFigure}`}
            style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 8 }}
          >
            {/* Tighter than the meta text: the name and a four-digit amount share the row at 320 dp. */}
            <RNText style={{ ...midnightEmber.text.meta, letterSpacing: 1, color: colors.label }}>{labels[leadFigure].toUpperCase()}</RNText>
            <RNText style={{ ...midnightEmber.text.hero, fontSize: 24, lineHeight: 28, color: colors.lead }}>
              {shown(leadFigure)}
            </RNText>
          </View>
        )}
        {!(part === 'pinned-min' && leadFigure) && (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', columnGap: 8 }}>
            {rest.map(cell)}
          </View>
        )}
        {noteLines.map((line) => (
          <Text key={line} variant="caption" style={{ color: colors.note }}>{line}</Text>
        ))}
      </View>
    );
  }

  return (
    <View testID={testID} accessible accessibilityLabel={a11y} style={{ marginBottom: 12 }}>
      {leadFigure && (
        <View testID={`driver-payment-${leadFigure}`} style={{ marginBottom: 8 }}>
          <RNText
            style={{ ...midnightEmber.text.meta, color: colors.label, marginBottom: 4 }}
          >
            {labels[leadFigure].toUpperCase()}
          </RNText>
          <RNText
            maxFontSizeMultiplier={leadMaxScale(windowWidth)}
            style={{
              ...midnightEmber.text.hero,
              ...(size === 'compact' ? { fontSize: 24, lineHeight: 28 } : null),
              color: colors.lead,
            }}
          >
            {shown(leadFigure)}
          </RNText>
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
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
