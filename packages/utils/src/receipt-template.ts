// ============================================================
// Ride receipt PDF template — passenger + driver variants.
// ============================================================
// Renders a single-page HTML payload that expo-print converts
// to PDF. Two variants share the same shell but diverge on the
// pricing breakdown and on whose name is highlighted.
//
// TG-36: the lines, their words and their sum come from farePresentation,
// the same as the screens and the e-mail. Nothing is worked out here.
//
// The receipt number is deterministic from the ride.id so the
// same ride always produces the same TR-YYYY-XXXXXXXX label —
// no DB sequence required at this layer. (When/if Cuban audit
// rules require strictly-sequential numbering, swap this for
// a `rides.receipt_no text UNIQUE` column populated by trigger.)
// Every label and value is escaped where it enters the markup (row, totalRow,
// shell): addresses, names and the payment label are free text, and the web
// writes this HTML into a window that shares tricigo.com's origin.
// ============================================================

import { escapeHtml } from './htmlSafety';
import { cubaTimeZone } from './date';
import {
  DRIVER_FARE_WORDS,
  driverFareRows,
  FARE_WORDS,
  fareAmount,
  fareLanguage,
  fareLineAmount,
  fareLinePhrase,
  fareReasonPhrases,
  RECEIPT_SERVICE_NAMES,
  receiptPayment,
  sayDriverFare,
  sayFare,
  type DriverFare,
  type FareBreakdown,
  type FareLanguage,
  type PaidMixed,
} from './farePresentation';

export interface BaseReceiptData {
  /** Format: 'TR-2026-A1B2C3D4' — see deriveReceiptNo() */
  receiptNo: string;
  rideId: string;
  /** ISO timestamp — usually completed_at, falls back to created_at. */
  date: string;
  pickupAddress: string;
  /** Intermediate stops (mid-ride waypoints), in visit order. */
  stops?: string[];
  dropoffAddress: string;
  /** The service slug, or a name already in the reader's language. */
  serviceType: string;
  distanceM: number;
  durationS: number;
  /** 'cash' | 'tricicoin' | 'corporate' | 'mixed', or a name already in the reader's language. */
  paymentMethod: string;
  /** Mixed payment: what came from the wallet and what was cash (paidMixed). */
  paid: PaidMixed | null;
  /** USD/CUP rate snapshot at ride completion. Null when unavailable. */
  exchangeRateUsdCup: number | null;
}

export interface PassengerReceiptData extends BaseReceiptData {
  variant: 'passenger';
  driverName: string | null;
  vehiclePlate: string | null;
  /** The lines, their sum and the reasons (rideFareBreakdown). */
  fare: FareBreakdown;
  /** A company's shipment: the total is its price, not what the company was charged (isCompanyChargeUnknown). */
  companyChargeUnknown?: boolean;
}

export interface DriverReceiptData extends BaseReceiptData {
  variant: 'driver';
  passengerName: string | null;
  /** What the driver charged and what is left (driverFare). */
  fare: DriverFare;
}

export type ReceiptData = PassengerReceiptData | DriverReceiptData;

/**
 * Build a stable, formal-looking receipt number from the ride id and
 * its completion date. Deterministic: same input always yields the
 * same output, so the number stays consistent if the receipt is
 * regenerated months later.
 */
export function deriveReceiptNo(rideId: string, dateISO: string): string {
  const year = new Date(dateISO).getFullYear();
  const hex = rideId.replace(/-/g, '').slice(0, 8).toUpperCase();
  return `TR-${year}-${hex}`;
}

interface Labels {
  passengerTitle: string;
  driverTitle: string;
  date: string;
  service: string;
  driver: string;
  vehicle: string;
  passenger: string;
  pickup: string;
  stop: string;
  dropoff: string;
  distanceTime: string;
  earningsBreakdown: string;
  rideTotal: string;
  payment: string;
  exchangeRateInfo: string;
  equivalent: string;
  rideRef: string;
  footer: string;
}

const LABELS: Record<FareLanguage, Labels> = {
  es: {
    passengerTitle: 'Comprobante de viaje',
    driverTitle: 'Comprobante de ingreso',
    date: 'Fecha',
    service: 'Servicio',
    driver: 'Conductor',
    vehicle: 'Vehículo',
    passenger: 'Pasajero',
    pickup: 'Recogida',
    stop: 'Parada',
    dropoff: 'Destino',
    distanceTime: 'Distancia · Tiempo',
    earningsBreakdown: 'Desglose del ingreso',
    rideTotal: 'Total del viaje',
    payment: 'Método de pago',
    exchangeRateInfo: 'Equivalencia (informativa)',
    equivalent: 'Equivale a',
    rideRef: 'ID del viaje',
    footer: '¡Gracias por viajar con TriciGo!',
  },
  en: {
    passengerTitle: 'Ride receipt',
    driverTitle: 'Earnings receipt',
    date: 'Date',
    service: 'Service',
    driver: 'Driver',
    vehicle: 'Vehicle',
    passenger: 'Passenger',
    pickup: 'Pickup',
    stop: 'Stop',
    dropoff: 'Destination',
    distanceTime: 'Distance · Time',
    earningsBreakdown: 'Earnings breakdown',
    rideTotal: 'Ride total',
    payment: 'Payment method',
    exchangeRateInfo: 'Equivalence (for information)',
    equivalent: 'Equals',
    rideRef: 'Ride ID',
    footer: 'Thank you for riding with TriciGo!',
  },
  pt: {
    passengerTitle: 'Comprovante de viagem',
    driverTitle: 'Comprovante de ganhos',
    date: 'Data',
    service: 'Serviço',
    driver: 'Motorista',
    vehicle: 'Veículo',
    passenger: 'Passageiro',
    pickup: 'Embarque',
    stop: 'Parada',
    dropoff: 'Destino',
    distanceTime: 'Distância · Tempo',
    earningsBreakdown: 'Detalhes do ganho',
    rideTotal: 'Total da viagem',
    payment: 'Método de pagamento',
    exchangeRateInfo: 'Equivalência (informativa)',
    equivalent: 'Equivale a',
    rideRef: 'ID da viagem',
    footer: 'Obrigado por viajar com a TriciGo!',
  },
};

const fmtUsd = (usd: number): string => '$' + usd.toFixed(2) + ' USD';

const DATE_LOCALE: Record<FareLanguage, string> = { es: 'es-CU', en: 'en-US', pt: 'pt-BR' };

const fmtDate = (iso: string, language: FareLanguage): string =>
  new Date(iso).toLocaleDateString(DATE_LOCALE[language], {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: cubaTimeZone(iso),
  });

/**
 * Pretty-print a trip duration in seconds. PR H (2026-05-25):
 * receipts used to render `Math.round(durationS / 60) + ' min'`,
 * which produced "0 min" for any trip shorter than 30 s — confusing
 * the user (reported on-device: short test trip showed "0 min" on
 * the receipt). Short trips now read as "<1 min" or, when the
 * duration is missing/zero (e.g. legacy completed rides with
 * actual_duration_s = 0), as "—" so the receipt doesn't lie.
 */
function fmtDuration(durationS: number): string {
  if (!Number.isFinite(durationS) || durationS <= 0) return '—';
  if (durationS < 60) return '<1 min';
  return Math.round(durationS / 60).toString() + ' min';
}

// The brand orange is for the name and the total, large and bold (3.3:1 on white). Every other
// text is black or this grey (7:1).
const BRAND = '#FF4D00';
const INK = '#1a1a1a';
const GREY = '#595959';

function row(label: string, value: string, opts: { mute?: boolean } = {}): string {
  return `<tr style="border-bottom:1px solid #f0f0f0;">
    <td style="padding:8px 12px 8px 0;color:${opts.mute ? GREY : INK};font-size:13px;vertical-align:top;">${escapeHtml(label)}</td>
    <td style="padding:8px 0;text-align:right;color:${INK};font-weight:500;font-size:13px;vertical-align:top;">${escapeHtml(value)}</td>
  </tr>`;
}

function totalRow(label: string, value: string): string {
  return `<tr>
    <td style="padding:14px 0 4px;color:${INK};font-size:14px;font-weight:700;border-top:2px solid ${BRAND};">${escapeHtml(label)}</td>
    <td style="padding:14px 0 4px;text-align:right;color:${BRAND};font-size:22px;font-weight:800;border-top:2px solid ${BRAND};">${escapeHtml(value)}</td>
  </tr>`;
}

function section(title: string): string {
  return `<h2 style="margin:0 0 8px;font-size:15px;font-weight:700;color:${INK};">${escapeHtml(title)}</h2>`;
}

function shell(title: string, receiptNo: string, language: FareLanguage, body: string, footer: string): string {
  return `<!DOCTYPE html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} ${escapeHtml(receiptNo)}</title></head>
<body style="font-family:Inter,-apple-system,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:${INK};background:#fff;">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;">
    <div>
      <h1 style="color:${BRAND};margin:0;font-size:30px;font-weight:800;letter-spacing:-0.02em;">TriciGo</h1>
      <p style="margin:6px 0 0;font-size:15px;font-weight:600;color:${INK};">${escapeHtml(title)}</p>
    </div>
    <div style="text-align:right;">
      <p style="margin:0;font-size:11px;color:${GREY};">N°</p>
      <p style="margin:2px 0 0;font-size:13px;font-weight:700;color:${INK};font-family:monospace;">${escapeHtml(receiptNo)}</p>
    </div>
  </div>
  ${body}
  <p style="text-align:center;color:${GREY};font-size:12px;margin-top:28px;">${escapeHtml(footer)}</p>
  <p style="text-align:center;color:${GREY};font-size:11px;margin-top:4px;">TriciGo · Cuba · soporte@tricigo.com</p>
</body></html>`;
}

/** The trip: who, when, from where to where. */
function tripTable(data: ReceiptData, l: Labels, language: FareLanguage, people: [string, string | null][]): string {
  const distKm = (data.distanceM / 1000).toFixed(1);
  return `<table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
    ${row(l.date, fmtDate(data.date, language), { mute: true })}
    ${row(l.service, RECEIPT_SERVICE_NAMES[language][data.serviceType] ?? data.serviceType, { mute: true })}
    ${people.map(([label, value]) => (value ? row(label, value, { mute: true }) : '')).join('')}
    ${row(l.pickup, data.pickupAddress, { mute: true })}
    ${(data.stops ?? []).map((s) => row(l.stop, s, { mute: true })).join('')}
    ${row(l.dropoff, data.dropoffAddress, { mute: true })}
    ${row(l.distanceTime, `${distKm} km · ${fmtDuration(data.durationS)}`, { mute: true })}
  </table>`;
}

function exchangeBox(data: ReceiptData, l: Labels, totalCup: number | null): string {
  const rate = data.exchangeRateUsdCup;
  if (rate == null || rate <= 0) return '';
  return `<div style="margin-top:14px;padding:10px 12px;background:#fafafa;border-radius:8px;font-size:12px;color:${GREY};">
    <p style="margin:0 0 3px;font-weight:600;color:${INK};">${l.exchangeRateInfo}</p>
    <p style="margin:0;">1 USD = ${fareAmount(rate)}</p>
    ${totalCup != null ? `<p style="margin:2px 0 0;">${l.equivalent} ${fmtUsd(totalCup / rate)}</p>` : ''}
  </div>`;
}

function paymentTable(data: ReceiptData, l: Labels, language: FareLanguage): string {
  return `<table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:14px;">
    ${row(l.payment, receiptPayment(language, data.paymentMethod, data.paid))}
    ${row(l.rideRef, data.rideId, { mute: true })}
  </table>`;
}

function passengerHtml(data: PassengerReceiptData, l: Labels, language: FareLanguage): string {
  const { fare } = data;
  const reasons = fareReasonPhrases(fare.reasons);
  const breakdown = `${section(FARE_WORDS[language].title)}
  <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:8px;">
    ${fare.lines.map((line) => row(sayFare(language, fareLinePhrase(line)), fareLineAmount(line))).join('')}
    ${totalRow(data.companyChargeUnknown ? l.rideTotal : FARE_WORDS[language].total_charged, fareAmount(fare.totalCup))}
  </table>
  ${reasons.map((phrase) => `<p style="margin:4px 0 0;font-size:12px;color:${GREY};">${escapeHtml(sayFare(language, phrase))}</p>`).join('')}`;

  return shell(
    l.passengerTitle,
    data.receiptNo,
    language,
    tripTable(data, l, language, [[l.driver, data.driverName], [l.vehicle, data.vehiclePlate]])
      + breakdown + exchangeBox(data, l, fare.totalCup) + paymentTable(data, l, language),
    l.footer,
  );
}

function driverHtml(data: DriverReceiptData, l: Labels, language: FareLanguage): string {
  const { fare } = data;
  const breakdown = `${section(l.earningsBreakdown)}
  <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:8px;">
    ${driverFareRows(fare).map((r) => row(sayDriverFare(language, r), r.amount)).join('')}
    ${fare.keepsCup != null ? totalRow(DRIVER_FARE_WORDS[language].you_keep, fareAmount(fare.keepsCup)) : ''}
  </table>`;

  return shell(
    l.driverTitle,
    data.receiptNo,
    language,
    tripTable(data, l, language, [[l.passenger, data.passengerName]])
      + breakdown + exchangeBox(data, l, fare.keepsCup)
      + paymentTable(data, l, language),
    l.footer,
  );
}

/** `language` is the app's (i18n.language). Any other than English or Portuguese prints Spanish. */
export function generateReceiptHTML(data: ReceiptData, language?: string | null): string {
  const lang = fareLanguage(language);
  return data.variant === 'passenger'
    ? passengerHtml(data, LABELS[lang], lang)
    : driverHtml(data, LABELS[lang], lang);
}
