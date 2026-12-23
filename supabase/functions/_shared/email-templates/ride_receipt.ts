// ============================================================
// TriciGo — Ride receipt email template
//
// Two senders:
//   - send-ride-receipt (the "Email receipt" button) adds `fare`, `paid`, `stops` and the
//     language of the app: the same lines, words and sum as the app, the web and the PDF (TG-36).
//   - trg_send_ride_receipt_at_commit (DB trigger on `rides` when a ride is completed) sends what
//     the price is made of, and send-email turns it into the same (ride-receipt-charge.ts, 00814).
//
// Without `fare` (a ride older than its snapshots, or a breakdown that could not be read) it says
// what was charged, the tip and the total, and where the breakdown is.
//
// Both payloads also carry base_fare, distance_charge, time_charge, surge_multiplier and
// discount_amount. They are the generic rates of the service, not what was charged: they never
// added up to the total, so they are not read (TG-36).
//
// All amounts arrive as integers (whole CUP). The service type is a slug.
// ============================================================

import { wrapHtml, COLORS, FONT_STACK, WEB_ORIGIN, escapeHtml, detailRow, totalRow } from './_layout.ts';
import { cubaTimeZone } from '../cuba-time.ts';
import {
  FARE_WORDS,
  fareAmount,
  fareLanguage,
  fareLineAmount,
  fareLinePhrase,
  fareReasonPhrases,
  RECEIPT_SERVICE_NAMES,
  receiptPayment,
  sayFare,
  type FareLanguage,
  type FareLine,
  type FareReasons,
  type PaidMixed,
} from '../fare-breakdown.ts';

export interface RideReceiptData {
  /** ISO timestamps; we format only `completed_at` for display. */
  completed_at: string;
  created_at: string;
  pickup_address: string;
  dropoff_address: string;
  driver_name: string;
  service_type: string;
  payment_method: string;
  distance_km: number;
  duration_minutes: number;
  /** What was charged, without the tip. */
  final_fare: number;
  tip_amount?: number | null;
  /** The language of the reader's app. Spanish without one. */
  locale?: string | null;
  /** The lines of the price, which add up to final_fare + tip_amount, and why it is that price. */
  fare?: { lines: FareLine[]; reasons: FareReasons } | null;
  paid?: PaidMixed | null;
  stops?: string[] | null;
}

interface Text {
  subject: string;
  done: string;
  title: string;
  thanks: string;
  driver: string;
  payment: string;
  /** Without the breakdown: the charge before the tip, and where the breakdown is. */
  ride_price: string;
  included: string;
  rides: string;
  help: string;
}

const TEXT: Record<FareLanguage, Text> = {
  es: {
    subject: 'Tu recibo de viaje TriciGo',
    done: 'Viaje completado',
    title: '¡Viaje completado!',
    thanks: 'Gracias por viajar con',
    driver: 'Conductor',
    payment: 'Método de pago',
    ride_price: 'Precio final del viaje',
    included: 'El precio ya incluye los descuentos, la espera y las paradas. El desglose está en el detalle del viaje, en la app y en la web.',
    rides: 'Ver mis viajes',
    help: '¿Algo no cuadra con tu viaje? Responde a este correo o escríbenos a soporte@tricigo.com.',
  },
  en: {
    subject: 'Your TriciGo ride receipt',
    done: 'Ride completed',
    title: 'Ride completed!',
    thanks: 'Thank you for riding with',
    driver: 'Driver',
    payment: 'Payment method',
    ride_price: 'Final ride price',
    included: 'The price already includes discounts, waiting and stops. The breakdown is in the ride details, in the app and on the website.',
    rides: 'See my rides',
    help: 'Something wrong with your ride? Reply to this email or write to soporte@tricigo.com.',
  },
  pt: {
    subject: 'Seu recibo de viagem TriciGo',
    done: 'Viagem concluída',
    title: 'Viagem concluída!',
    thanks: 'Obrigado por viajar com a',
    driver: 'Motorista',
    payment: 'Método de pagamento',
    ride_price: 'Preço final da viagem',
    included: 'O preço já inclui os descontos, a espera e as paradas. Os detalhes da tarifa estão nos detalhes da viagem, no app e no site.',
    rides: 'Ver minhas viagens',
    help: 'Algo errado com sua viagem? Responda a este e-mail ou escreva para soporte@tricigo.com.',
  },
};

export function rideReceiptSubject(locale?: string | null): string {
  return TEXT[fareLanguage(locale)].subject;
}

export function rideReceiptHtml(data: RideReceiptData): string {
  const language = fareLanguage(data.locale);
  const text = TEXT[language];
  const words = FARE_WORDS[language];
  const tip = data.tip_amount ?? 0;
  const total = fareAmount(data.final_fare + tip);

  const rows = data.fare
    ? data.fare.lines.map((line) => detailRow(sayFare(language, fareLinePhrase(line)), fareLineAmount(line)))
    : tip > 0
      ? [detailRow(text.ride_price, fareAmount(data.final_fare)), detailRow(words.tip, `+${fareAmount(tip)}`)]
      : [];
  const notes = data.fare
    ? fareReasonPhrases(data.fare.reasons).map((phrase) => sayFare(language, phrase))
    : [text.included];

  const body = `
    <p style="margin: 0 0 8px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${text.thanks} <strong>TriciGo</strong>.
    </p>
    <p style="margin: 0 0 24px;">
      ${escapeHtml(formatRideDate(data.completed_at, language))} · ${escapeHtml(RECEIPT_SERVICE_NAMES[language][data.service_type] ?? data.service_type)}
      ${data.driver_name ? ` · ${text.driver} <strong style="color: ${COLORS.ink};">${escapeHtml(data.driver_name)}</strong>` : ''}
      · ${data.distance_km.toFixed(1)} km · ${data.duration_minutes.toFixed(0)} min
    </p>

    ${tripRouteBlock([data.pickup_address, ...(data.stops ?? []), data.dropoff_address])}

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 24px 0 8px;">
      ${rows.join('\n')}
      ${totalRow(words.total_charged, total)}
    </table>
    ${notes.map((note) => `
    <p style="margin: 4px 0 0; font-family: ${FONT_STACK}; font-size: 13px; color: ${COLORS.muted};">${escapeHtml(note)}</p>`).join('')}

    <p style="margin: 16px 0 0; font-family: ${FONT_STACK}; font-size: 13px; color: ${COLORS.muted};">
      ${text.payment}: <strong style="color: ${COLORS.text};">${escapeHtml(receiptPayment(language, data.payment_method, data.paid))}</strong>
    </p>
  `;

  return wrapHtml({
    lang: language,
    preheader: `${text.done} · ${total}`,
    hero: { title: text.title, subtitle: `${words.total_charged}: ${total}` },
    body,
    cta: data.fare ? undefined : { label: text.rides, href: `${WEB_ORIGIN}/rides` },
    footerNote: text.help,
  });
}

// ── Helpers ──────────────────────────────────────────────────────

/** The trip from the pickup to the destination, one row for each point. */
function tripRouteBlock(points: string[]): string {
  const dot = (color: string) => `<span style="display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: ${color}; vertical-align: middle;"></span>`;
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background: ${COLORS.bgPage}; border-radius: 10px; padding: 16px;">
      ${points.map((point, i) => `
      <tr>
        <td style="padding: 4px 12px 4px 0; vertical-align: top;">
          ${dot(i === 0 ? COLORS.success : i === points.length - 1 ? COLORS.primary : COLORS.muted)}
        </td>
        <td style="padding: 4px 0; font-family: ${FONT_STACK}; font-size: 14px; color: ${COLORS.text}; line-height: 1.4;">
          ${escapeHtml(point)}
        </td>
      </tr>`).join('')}
    </table>`;
}

const DATE_LOCALE: Record<FareLanguage, string> = { es: 'es', en: 'en-US', pt: 'pt-BR' };

/** Cuba's clock, whatever the reader's language. */
export function formatRideDate(iso: string, language: FareLanguage): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(DATE_LOCALE[language], {
      day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
      timeZone: cubaTimeZone(d),
    });
  } catch {
    return iso;
  }
}
