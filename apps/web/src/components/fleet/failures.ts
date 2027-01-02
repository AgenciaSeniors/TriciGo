// What a failed action of the owner says, as in the app. The service's own text
// is a technical line or a sentence only in Spanish, so it is never shown.

import { fleetActionFailure, type FleetActionFailure } from '@tricigo/utils/fleet/fleetMemberActions';

const TEXT_KEYS: Record<FleetActionFailure, string> = {
  too_soon: 'fleet.error_too_soon',
  limit: 'fleet.error_limit',
  invite_failed: 'fleet.error_invite_failed',
  reviewed: 'fleet.error_reviewed',
  not_removed: 'fleet.error_not_removed',
  exists: 'fleet.add_driver_exists',
  not_updated: 'fleet.edit_not_updated',
  unanswered: 'fleet.error_unanswered',
  already_sent: 'fleet.error_already_sent',
  failed: 'fleet.error_action_failed',
};

/** `otherwise` is the sentence of an action that has its own for a failure nobody foresaw. */
export function fleetFailure(err: unknown, otherwise?: string): { kind: FleetActionFailure; textKey: string } {
  const kind = fleetActionFailure(err);
  return { kind, textKey: kind === 'failed' && otherwise ? otherwise : TEXT_KEYS[kind] };
}
