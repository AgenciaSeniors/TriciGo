// Driver income statement requested by send-ride-receipt. Values come from 00751,
// with the same final pricing snapshot and arithmetic as the driver PDF.
import { wrapHtml, escapeHtml, detailRow, totalRow } from './_layout.ts';
import { cubaTimeZone } from '../cuba-time.ts';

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
}

export const rideDriverReceiptSubject = 'Tu comprobante de ingreso TriciGo';

// Keep the rider receipt's service and payment names for the same trip.
export const SERVICE_LABELS: Record<string, string> = {
  triciclo_basico: 'Triciclo',
  triciclo_premium: 'Triciclo Premium',
  triciclo_cargo: 'Triciclo Cargo',
  moto_standard: 'Moto',
  auto_standard: 'Auto',
  auto_confort: 'Confort',
  mensajeria: 'Mensajería',
  bicicleta_envio: 'Bicicleta',
};
const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  tricicoin: 'Créditos TriciCoin',
  mixed: 'Mixto (créditos TriciCoin + efectivo)',
  stripe: 'Tarjeta',
  corporate: 'Cuenta corporativa',
  tropipay: 'Tarjeta',
};

function fmtCup(n: number): string {
  return `${Math.round(n).toLocaleString('es')} CUP`;
}

function formatRideDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('es', {
      day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(d),
    });
  } catch {
    return iso;
  }
}

export function rideDriverReceiptHtml(data: RideDriverReceiptData): string {
  const route = [
    detailRow('Origen', data.pickup_address),
    ...(data.stops ?? []).map((stop, i) => detailRow(`Parada ${i + 1}`, stop)),
    detailRow('Destino', data.dropoff_address),
  ];
  const amounts = [
    detailRow('Tarifa cobrada', fmtCup(data.gross_fare)),
    detailRow(`Comisión de la plataforma (${Math.round(data.commission_rate * 100)} %)`, `−${fmtCup(data.commission_amount)}`),
    ...(data.tip_amount > 0 ? [detailRow('Propina', fmtCup(data.tip_amount))] : []),
    totalRow('Tu ganancia', fmtCup(data.net_earnings)),
  ];
  const cashNote = data.payment_method === 'cash'
    ? 'Cobraste el viaje en efectivo; la comisión se descontó de tu saldo TriciCoin.'
    : data.payment_method === 'mixed'
      ? 'Cobraste la parte en efectivo del viaje; la comisión se descontó de tu saldo TriciCoin.'
      : '';

  return wrapHtml({
    preheader: `Tu ganancia: ${fmtCup(data.net_earnings)}`,
    hero: { title: 'Comprobante de Ingreso', subtitle: `Tu ganancia: ${fmtCup(data.net_earnings)}` },
    body: `
      <p>${escapeHtml(formatRideDate(data.completed_at ?? data.created_at))} · ${escapeHtml(SERVICE_LABELS[data.service_type] ?? data.service_type)}</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        ${route.join('\n')}
        ${detailRow('Distancia', `${data.distance_km.toFixed(1)} km`)}
        ${detailRow('Duración', `${data.duration_minutes.toFixed(0)} min`)}
      </table>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 24px 0 8px;">
        ${amounts.join('\n')}
      </table>
      <p>Método de pago: ${escapeHtml(PAYMENT_LABELS[data.payment_method] ?? data.payment_method)}</p>
      ${cashNote ? `<p>${escapeHtml(cashNote)}</p>` : ''}
    `,
    footerNote: '¿Algo no cuadra con tu viaje? Responde a este correo o escríbenos a soporte@tricigo.com.',
  });
}
