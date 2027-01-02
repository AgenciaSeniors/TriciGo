import type { CanceledByRole } from '@tricigo/api';
import { cancellationReasonText } from '@tricigo/utils';

type TFunction = (key: string, options?: { defaultValue?: string }) => string;

const CANCELED_BY_FALLBACK: Record<CanceledByRole, string> = {
  customer: 'Pasajero',
  driver: 'Conductor',
  staff: 'Soporte',
  system: 'Sistema',
  unknown: 'Sin dato',
};

/**
 * Who canceled a ride and why, for the rides list and the ride detail. The
 * reason goes through cancellationReasonText (TG-98): a stored code such as
 * `searching_abandoned` becomes its sentence, and an unknown code is left out.
 */
export function rideCancelSummary(
  t: TFunction,
  role: CanceledByRole | null | undefined,
  reason: string | null | undefined,
  ride: { is_scheduled?: boolean | null } = {},
): string {
  const who = role
    ? t(`panel_view.canceled_by_${role}`, { defaultValue: CANCELED_BY_FALLBACK[role] })
    : t('panel_view.canceled_by_unknown', { defaultValue: 'Sin dato' });
  const why = cancellationReasonText(reason, t, ride);
  return why ? `${who} · ${why}` : who;
}
