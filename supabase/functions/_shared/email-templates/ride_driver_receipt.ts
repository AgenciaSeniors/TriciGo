// Driver income statement requested by send-ride-receipt: the trip from
// _ride_driver_receipt_email_data (00751) and the same lines and words as the driver app and the
// driver PDF (TG-332, TG-36).
import { wrapHtml, escapeHtml, detailRow, totalRow } from './_layout.ts';
import { formatRideDate } from './ride_receipt.ts';
import {
  DRIVER_FARE_WORDS,
  driverFare,
  driverFareRows,
  fareAmount,
  fareLanguage,
  RECEIPT_SERVICE_NAMES,
  receiptPayment,
  sayDriverFare,
  type DriverFare,
  type FareLanguage,
  type PaidMixed,
} from '../fare-breakdown.ts';

export interface RideDriverReceiptData {
  completed_at: string | null;
  created_at: string;
  pickup_address: string;
  dropoff_address: string;
  stops: string[];
  service_type: string;
  payment_method: string;
  distance_km: number;
  duration_minutes: number;
  gross_fare: number;
  commission_rate: number;
  commission_amount: number;
  tip_amount: number;
  net_earnings: number;
  /** The language of the driver's app. Spanish without one. */
  locale?: string | null;
  /** With the waiting charge and the promotion subsidy, which the SQL data does not have. */
  fare?: DriverFare | null;
  /** Mixed payment: what came from the rider's wallet and what was cash. */
  paid?: PaidMixed | null;
}

interface Text {
  subject: string;
  title: string;
  pickup: string;
  stop: string;
  dropoff: string;
  distance: string;
  duration: string;
  payment: string;
  cash: string;
  mixed: string;
  help: string;
}

const TEXT: Record<FareLanguage, Text> = {
  es: {
    subject: 'Tu comprobante de ingreso TriciGo',
    title: 'Comprobante de ingreso',
    pickup: 'Recogida',
    stop: 'Parada',
    dropoff: 'Destino',
    distance: 'Distancia',
    duration: 'Duración',
    payment: 'Método de pago',
    cash: 'Cobraste el viaje en efectivo; la comisión se descontó de tu saldo TriciCoin.',
    mixed: 'Cobraste la parte en efectivo del viaje; la comisión se descontó de tu saldo TriciCoin.',
    help: '¿Algo no cuadra con tu viaje? Responde a este correo o escríbenos a soporte@tricigo.com.',
  },
  en: {
    subject: 'Your TriciGo earnings receipt',
    title: 'Earnings receipt',
    pickup: 'Pickup',
    stop: 'Stop',
    dropoff: 'Destination',
    distance: 'Distance',
    duration: 'Duration',
    payment: 'Payment method',
    cash: 'You collected the fare in cash; the commission was taken from your TriciCoin balance.',
    mixed: 'You collected the cash part of the fare; the commission was taken from your TriciCoin balance.',
    help: 'Something wrong with your ride? Reply to this email or write to soporte@tricigo.com.',
  },
  pt: {
    subject: 'Seu comprovante de ganhos TriciGo',
    title: 'Comprovante de ganhos',
    pickup: 'Embarque',
    stop: 'Parada',
    dropoff: 'Destino',
    distance: 'Distância',
    duration: 'Duração',
    payment: 'Método de pagamento',
    cash: 'Você recebeu a viagem em dinheiro; a comissão foi descontada do seu saldo TriciCoin.',
    mixed: 'Você recebeu a parte em dinheiro da viagem; a comissão foi descontada do seu saldo TriciCoin.',
    help: 'Algo errado com sua viagem? Responda a este e-mail ou escreva para soporte@tricigo.com.',
  },
};

export function rideDriverReceiptSubject(locale?: string | null): string {
  return TEXT[fareLanguage(locale)].subject;
}

export function rideDriverReceiptHtml(data: RideDriverReceiptData): string {
  const language = fareLanguage(data.locale);
  const text = TEXT[language];
  // A send-ride-receipt from before TG-36 does not send it: the statement says what it said then.
  const fare = data.fare ?? driverFare(
    { final_fare_cup: data.gross_fare, tip_amount: data.tip_amount },
    { commissionCup: data.commission_amount, commissionRate: data.commission_rate, subsidyCup: 0 },
  );
  const keeps = fare.keepsCup == null ? null : `${DRIVER_FARE_WORDS[language].you_keep} ${fareAmount(fare.keepsCup)}`;
  const route = [
    detailRow(text.pickup, data.pickup_address),
    ...(data.stops ?? []).map((stop, i) => detailRow(`${text.stop} ${i + 1}`, stop)),
    detailRow(text.dropoff, data.dropoff_address),
  ];
  const amounts = driverFareRows(fare).map((row) => detailRow(sayDriverFare(language, row), row.amount));
  if (fare.keepsCup != null) amounts.push(totalRow(DRIVER_FARE_WORDS[language].you_keep, fareAmount(fare.keepsCup)));
  // The note says the commission was taken: only when the ride has one recorded.
  const cashNote = fare.commissionCup == null ? '' : data.payment_method === 'cash' ? text.cash : data.payment_method === 'mixed' ? text.mixed : '';

  return wrapHtml({
    lang: language,
    preheader: keeps ?? text.title,
    hero: { title: text.title, subtitle: keeps ?? undefined },
    body: `
      <p>${escapeHtml(formatRideDate(data.completed_at ?? data.created_at, language))} · ${escapeHtml(RECEIPT_SERVICE_NAMES[language][data.service_type] ?? data.service_type)}</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        ${route.join('\n')}
        ${detailRow(text.distance, `${data.distance_km.toFixed(1)} km`)}
        ${detailRow(text.duration, `${data.duration_minutes.toFixed(0)} min`)}
      </table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 24px 0 8px;">
        ${amounts.join('\n')}
      </table>
      <p>${text.payment}: ${escapeHtml(receiptPayment(language, data.payment_method, data.paid))}</p>
      ${cashNote ? `<p>${escapeHtml(cashNote)}</p>` : ''}
    `,
    footerNote: text.help,
  });
}
