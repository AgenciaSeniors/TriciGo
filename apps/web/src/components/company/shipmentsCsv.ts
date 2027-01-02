import type { BusinessShipment, ParcelStateRow } from '@tricigo/api';
import { cancellationReasonText, csvCell, TRICICOIN_NAME, utcIsoToHavanaLocal } from '@tricigo/utils';
import { inList, shipmentBadge } from './shopParcel';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A day and an hour of Cuba that a spreadsheet reads as a date in any language. */
const cubanTime = (iso: string | null) => (iso ? utcIsoToHavanaLocal(iso).replace('T', ' ') : '');

/**
 * The shipments as a file for a spreadsheet, with what their reader sees on the page. Excel splits a CSV on the
 * list separator of its computer: a semicolon in Spanish and in Portuguese, where a comma would leave all in one
 * column. The mark at the start is what makes it read the accents.
 */
export function shipmentsCsv(rows: readonly BusinessShipment[], { parcels, t, language, charges, shownAddress }: {
  parcels: ReadonlyMap<string, ParcelStateRow>;
  t: Translate;
  language: string;
  /** What was charged is only for who manages the business. */
  charges: boolean;
  shownAddress: (address: string) => string;
}): string {
  const table = [
    [t('web:business_shipments.reference'), t('web:business_shipments.requested_at'), t('web:business_shipments.state'), t('web:business_shipments.requested_by'), t('web:business_shipments.followed_by'), t('web:business_shipments.branch'), t('web:business_shipments.destination'), t('web:business_shipments.recipient'), `${t('web:business_shipments.price')} (${TRICICOIN_NAME})`,
      ...(charges ? [`${t('web:business_shipments.charged')} (${TRICICOIN_NAME})`, `${t('web:business_shipments.extra')} (${TRICICOIN_NAME})`] : []), t('web:business_shipments.ended_at'), t('web:business_shipments.reason')],
    ...rows.map((row) => [
      shipmentReference(row.ride_id), cubanTime(row.requested_at), t(`web:${shipmentBadge(row.status, inList(parcels, row.ride_id)).textKey}`),
      row.requested_by_name, row.requester_left ? row.followed_by_name : '', row.pickup_name, shownAddress(row.dropoff_address ?? ''), row.recipient_name, row.state === 'canceled' || row.pickup_id === null ? '' : row.fare_cup,
      ...(charges ? [row.charged_cup, row.extra_cup] : []), cubanTime(row.completed_at ?? row.canceled_at),
      row.state === 'canceled' ? cancellationReasonText(row.cancellation_reason, t) : '',
    ]),
  ];
  const separator = language.startsWith('en') ? ',' : ';';
  return `\uFEFF${table.map((line) => `${line.map(csvCell).join(separator)}\r\n`).join('')}`;
}

/** Enough of the id of a shipment to name it to support. Without the mark, a spreadsheet reads 12345E67 as a number. */
export const shipmentReference = (id: string) => `#${id.slice(0, 8).toUpperCase()}`;

export function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari reads it after the press.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
