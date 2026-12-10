import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { isDeliveryRide } from '@/lib/deliveryCopy';
import { useThemeStore } from '@/stores/theme.store';
import {
  ridePaymentView,
  type RidePaymentInput,
  type RidePaymentKind,
  type RidePaymentSplit,
  type RidePaymentView,
} from '@/lib/ridePayment';

interface RidePaymentLineProps {
  ride: RidePaymentInput & { ride_mode?: string | null };
  /** The ride's fare splits: with invitees the rider pays their own part. */
  splits?: ReadonlyArray<RidePaymentSplit>;
}

interface Line {
  key: string;
  values?: Record<string, string>;
}

const ICONS: Record<RidePaymentKind, React.ComponentProps<typeof Ionicons>['name']> = {
  cash: 'cash-outline',
  tricicoin: 'wallet-outline',
  mixed: 'cash-outline',
  corporate: 'business-outline',
};

/** A mixed ride with nothing on one side reads as the other method. */
function shownKind(view: RidePaymentView): RidePaymentKind {
  if (view.kind !== 'mixed') return view.kind;
  if (view.cashCup === 0) return 'tricicoin';
  if (view.walletTrc === 0) return 'cash';
  return 'mixed';
}

/**
 * What the line says: one main sentence and its notes (TG-109).
 *
 * Before completion every figure carries "~" and a note that it is an estimate.
 * At the destination a passenger ride says what to hand over ("Paga ~1,544 CUP
 * en efectivo"); a delivery keeps the neutral wording, because its sender is
 * usually not in the car. Once closed the line says only what the server
 * recorded: the amount and the method, never that the cash changed hands.
 */
function paymentLines(view: RidePaymentView, isDelivery: boolean): { main: Line; notes: Line[] } {
  const kind = shownKind(view);
  const cash = formatCUP(view.cashCup);
  const wallet = formatTRC(view.walletTrc);
  const amount = kind === 'cash' ? cash : kind === 'tricicoin' ? wallet : formatCUP(view.companyCup);
  const values: Record<string, string> = kind === 'mixed' ? { cash, wallet } : { amount };

  if (view.fixed) {
    const notes: Line[] = view.tipTrc > 0 ? [{ key: 'ride_payment.note_tip_wallet', values: { amount: formatTRC(view.tipTrc) } }] : [];
    return { main: { key: `ride_payment.closed_${kind}`, values }, notes };
  }

  const imperative = view.phase !== 'before' && !isDelivery;
  const main: Line = { key: `ride_payment.${imperative ? 'arrived' : 'before'}_${kind}`, values };
  const notes: Line[] = [];
  if (imperative && kind === 'mixed') notes.push({ key: 'ride_payment.note_mixed_wallet', values: { wallet } });
  if (kind === 'tricicoin' || kind === 'mixed') notes.push({ key: 'ride_payment.note_wallet_short' });
  notes.push({
    key:
      view.phase === 'before'
        ? 'ride_payment.note_estimate'
        : view.phase === 'arrived'
          ? 'ride_payment.note_estimate_end'
          : 'ride_payment.note_estimate_closed',
  });
  return { main, notes };
}

/**
 * The amount the rider pays and how, from the search to the end of the ride (TG-109).
 * Prominent at the destination, a plain row before it, and a caption once closed.
 */
export function RidePaymentLine({ ride, splits = [] }: RidePaymentLineProps) {
  const { t } = useTranslation('rider');
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const view = ridePaymentView(ride, splits);
  if (!view) return null;
  const { main, notes } = paymentLines(view, isDeliveryRide(ride));
  const mainText = t(main.key, main.values);
  const noteTexts = notes.map((note) => t(note.key, note.values));
  const label = [mainText, ...noteTexts].join(' ');

  if (view.phase === 'closed') {
    return (
      <View testID="ride-payment-line" className="items-center mb-2 px-4" accessible accessibilityLabel={label}>
        <Text variant="caption" color="secondary" className="text-center">{mainText}</Text>
        {noteTexts.map((note) => (
          <Text key={note} variant="caption" color="tertiary" className="text-center mt-1">{note}</Text>
        ))}
      </View>
    );
  }

  const arrived = view.phase === 'arrived';
  const accent = '#FF4D00';
  return (
    <View
      testID="ride-payment-line"
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion={arrived ? 'polite' : 'none'}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginHorizontal: 16,
        marginTop: arrived ? 12 : 8,
        marginBottom: 8,
        paddingVertical: arrived ? 14 : 10,
        paddingHorizontal: 14,
        borderRadius: 14,
        borderWidth: arrived ? 1.5 : 1,
        borderColor: arrived ? accent : isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
        backgroundColor: arrived
          ? (isDark ? 'rgba(255,77,0,0.14)' : '#FFF5F0')
          : (isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)'),
      }}
    >
      <Ionicons name={ICONS[shownKind(view)]} size={arrived ? 24 : 18} color={accent} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, marginLeft: 10 }}>
        <Text variant={arrived ? 'h4' : 'bodySmall'} style={{ fontWeight: '700' }}>{mainText}</Text>
        {noteTexts.map((note) => (
          <Text key={note} variant="caption" color="secondary" style={{ marginTop: 4 }}>{note}</Text>
        ))}
      </View>
    </View>
  );
}
