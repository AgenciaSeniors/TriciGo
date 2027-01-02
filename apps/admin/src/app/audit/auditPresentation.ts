import type { AdminAction } from '@tricigo/types';
import { isAuditUuid } from '@tricigo/api/services/admin';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { PLATFORM_USER_ID } from '@/components/data/PersonCell';
import { formatAdminDate } from '@/lib/formatDate';
import {
  AUDIT_ACTION_LABEL, AUDIT_TARGET_LABEL, DOC_TYPE_LABEL, FRAUD_TYPE_LABEL, PAYMENT_LABEL,
  SERVICE_TYPE_LABEL, USER_LEVEL_LABEL, USER_ROLE_LABEL, VEHICLE_TYPE_LABEL, labelFor, type LabelEntry,
} from '@/lib/labels';
import { getStatusLabel, type StatusDomain } from '@/lib/status-registry';

type Action = keyof typeof AUDIT_ACTION_LABEL;
type Target = keyof typeof AUDIT_TARGET_LABEL;
type Translate = Parameters<typeof labelFor>[0];
type Route = '/users/' | '/drivers/' | '/rides/' | '/incidents/' | '/cancellations/' | '/businesses/' | '/support?ticket=';

const routes: [Target, Route, Action[]][] = [
  ['user', '/users/', ['block_user', 'unblock_user', 'set_user_level', 'promote_user_role', 'freeze_wallet',
    'unfreeze_wallet', 'send_gift', 'send_gift_on_behalf', 'missed_rider_contacted', 'team_invite_accepted',
    'team_role_changed', 'team_member_removed', 'moto_deportiva_remove_subscriber']],
  ['driver_profile', '/users/', ['grant_grace_trips']],
  ['support_staff', '/users/', ['support_shift_on', 'support_shift_off', 'support_shift_number', 'support_shift_auto_off']],
  ['driver_profile', '/drivers/', ['approve_driver', 'reject_driver', 'suspend_driver', 'auto_approve_driver',
    'log_driver_outreach', 'moto_deportiva_add_pilot', 'moto_deportiva_remove_pilot']],
  ['ride', '/rides/', ['cancel_ride', 'auto_fail_tropipay', 'support_offer_ride', 'support_assign_ride',
    'support_change_service', 'support_propose_service', 'support_release_ride', 'support_advance_ride',
    'support_complete_ride', 'support_take_ride']],
  ['incident_report', '/incidents/', ['incident_investigating', 'incident_resolved', 'incident_dismissed', 'auto_close_incident']],
  ['cancellation_review', '/cancellations/', ['collusion_dismiss', 'collusion_warning', 'collusion_reputation', 'collusion_reversed']],
  ['corporate_account', '/businesses/', ['approve_corporate', 'reject_corporate', 'suspend_corporate',
    'reactivate_corporate', 'set_corporate_commission']],
  ['support_ticket', '/support?ticket=', ['ticket_reply', 'ticket_status']],
];

export function targetHref(row: AdminAction) {
  if (!isAuditUuid(row.target_id)) return null;
  const route = routes.find(([target, , actions]) => row.target_type === target && actions.some(a => a === row.action));
  return route ? route[1] + row.target_id : null;
}

const automated = new Set(['auto_approve_driver', 'auto_fail_tropipay', 'auto_close_incident',
  'auto_resolve_fraud', 'support_shift_auto_off']);

export function attribution(row: AdminAction) {
  return {
    automatic: row.admin_id === PLATFORM_USER_ID || automated.has(row.action),
    caption: row.action === 'support_shift_auto_off' ? 'audit.affected_staff'
      : row.action === 'team_invite_accepted' ? 'audit.invited_by' : null,
  };
}

// A formatter may show an allowed part of a snapshot and report that it left internal fields out.
interface PartialValue { text: string; withheld: true }
type Simple = (value: unknown, t: Translate) => string | undefined;
type Formatter = (value: unknown, t: Translate) => string | PartialValue | undefined;
const count: Simple = value => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('es-CU') : undefined;
const flag: Simple = (v, t) => typeof v === 'boolean' ? t(v ? 'audit.yes' : 'audit.no') : undefined;
const cup: Simple = v => typeof v === 'number' && Number.isSafeInteger(v) ? formatCUP(v) : undefined;
const trc: Simple = v => typeof v === 'number' && Number.isSafeInteger(v) ? formatTRC(v) : undefined;
const date: Simple = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v)
  && Number.isFinite(Date.parse(v)) ? formatAdminDate(v) : undefined;

function label(map: Record<string, LabelEntry>): Simple {
  return (v, t) => typeof v === 'string' && Object.hasOwn(map, v) ? labelFor(t, map, v) : undefined;
}

function status(domain: StatusDomain): Simple {
  return (v, t) => typeof v === 'string' && !Object.hasOwn(Object.prototype, v) ? getStatusLabel(domain, v, t) : undefined;
}

function choice(prefix: string, values: string[]): Simple {
  return (v, t) => typeof v === 'string' && values.includes(v) ? t(prefix + v) : undefined;
}

function snapshot(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const bonusStatus = choice('audit.bonus_', ['paid', 'disabled', 'no_driver', 'invalid_amount', 'already_paid', 'no_phone', 'failed']);
const bonus: Formatter = (v, t) => {
  if (!snapshot(v) || v.redacted) return;
  const result = bonusStatus(v.status, t);
  if (!result) return;
  // 00691 pays it into the driver's tricicoin wallet.
  const amount = v.status === 'paid' ? trc(v.amount_cup, t) : undefined;
  if (v.status === 'paid' && !amount) return;
  const text = amount ? result + ' · ' + amount : result;
  // 00691 also stores transaction_id. Only say that something was left out, never what.
  return Object.keys(v).some(key => key !== 'status' && key !== 'amount_cup') ? { text, withheld: true } : text;
};

const flagKey: Simple = v => typeof v === 'string' && /^[a-z0-9_]{1,80}$/.test(v) ? v : undefined;
const driver = status('driver');
const ride = status('ride');
const incident = status('incident');
const dispute = status('dispute');
const verification = status('verification');
const role = label(USER_ROLE_LABEL);
const shift = { on_shift: flag, handed_over: count, kept: count, picked_up: count };
const fare = { service_type: label(SERVICE_TYPE_LABEL), estimated_fare_cup: cup };
const vehicle = { review_status: verification, type: label(VEHICLE_TYPE_LABEL), chosen: flag };
const resolution = choice('disputes.resolution_', ['full_refund', 'partial_refund', 'credit', 'no_action', 'warning_issued']);

// Only fields with a reviewed writer and a typed formatter may reach the DOM.
const fields: Partial<Record<Action, Record<string, Formatter>>> = {
  approve_driver: { status: driver, bonus },
  reject_driver: { status: driver },
  suspend_driver: { status: driver },
  auto_approve_driver: { auto: flag, selfie_gated: flag },
  log_driver_outreach: { channel: choice('audit.channel_', ['whatsapp', 'llamada', 'sms', 'otro']) },
  reopen_document: { is_verified: flag, verified_at: date, document_type: label(DOC_TYPE_LABEL) },
  upload_driver_document: { document_type: label(DOC_TYPE_LABEL) },
  vehicle_no_plate: { has_plate: flag },
  approve_vehicle: vehicle,
  reject_vehicle: vehicle,
  approve_vehicle_sport: vehicle,
  reject_vehicle_sport: vehicle,
  confirm_vehicle_plate: vehicle,
  auto_fail_tropipay: { auto: flag },
  cancel_ride: { status: ride },
  support_offer_ride: {
    offer_status: choice('ride_assist.offer_status_', ['pending', 'accepted', 'rejected', 'expired', 'superseded']),
    mode: choice('audit.mode_', ['created', 'extended', 'rearmed']), expires_at: date,
  },
  support_assign_ride: { status: ride },
  support_change_service: { ...fare, discount_amount_cup: cup },
  support_propose_service: fare,
  support_release_ride: { status: ride, offers_reopened: count },
  support_advance_ride: { status: ride, driver_arrived_at: date, pickup_at: date, wait_minutes: count, wait_cup: cup },
  support_complete_ride: { status: ride, final_fare_cup: cup, payment_method: label(PAYMENT_LABEL), cash_amount_cup: cup, wallet_amount_cup: trc },
  support_shift_on: shift,
  support_shift_off: shift,
  support_shift_number: shift,
  support_shift_auto_off: { on_shift: flag, missed_in_a_row: count, handed_over: count, kept: count },
  incident_investigating: { status: incident },
  incident_resolved: { status: incident },
  incident_dismissed: { status: incident },
  auto_close_incident: { hours_after_resolved: count, auto: flag },
  ticket_reply: { status: status('support') },
  ticket_status: { status: status('support') },
  lost_item_notes: { status: status('lost_item') },
  lost_item_closed: { status: status('lost_item') },
  dispute_taken: { status: dispute },
  dispute_resolved: { status: dispute, resolution, refund_amount_trc: trc },
  dispute_escalated: { status: dispute, resolution, suggested_trc: trc },
  dispute_escalation_refunded: { refund_amount_trc: trc, resolution },
  hide_review: { is_visible: flag },
  show_review: { is_visible: flag },
  resolve_fraud_alert: { alert_type: label(FRAUD_TYPE_LABEL) },
  auto_resolve_fraud: { hours_elapsed: count, auto: flag },
  collusion_dismiss: { risk_score: count },
  collusion_warning: { risk_score: count },
  collusion_reputation: { risk_score: count },
  review_driver_cancellation: { pause_until: date, reviewed_at: date, pause_lifted: flag },
  set_user_level: { level: label(USER_LEVEL_LABEL) },
  promote_user_role: { role },
  delete_pending_account: { driver_status: driver, rides_as_customer: count, rides_as_driver: count },
  team_invite_created: { role },
  team_invite_resent: { expires_at: date },
  team_invite_canceled: { role },
  team_invite_accepted: { role, sessions_closed: count },
  team_role_changed: { role },
  team_member_removed: { role },
  approve_corporate: { status: status('corporate'), fleet: flag },
  reject_corporate: { status: status('corporate'), fleet: flag },
  approve_fleet_member: { status: verification },
  reject_fleet_member: { status: verification },
  moto_deportiva_switch: { is_active: flag },
  moto_deportiva_add_pilot: { pilot: flag },
  moto_deportiva_remove_pilot: { pilot: flag },
  moto_deportiva_remove_subscriber: { subscribed: flag },
  update_signup_driver_bonus: { driver_bonus_cup: cup },
  insert_feature_flag: { value: flag },
  // The key only comes with a rename, and only in what it was before.
  update_feature_flag: { value: flag, key: flagKey },
  delete_feature_flag: { value: flag },
};

function safeSide(row: AdminAction, side: unknown, t: Translate) {
  const values = new Map<string, string>();
  if (side == null) return { values, withheld: false };
  if (!snapshot(side)) return { values, withheld: true };
  const config = row.target_type === 'platform_config'
    && ['insert_platform_config', 'update_platform_config', 'delete_platform_config'].includes(row.action);
  if (config && (side.redacted || row.target_id !== 'driver_approval_bonus_cup')) {
    values.set('value', t('audit.protected'));
    return { values, withheld: false };
  }
  if (side.redacted) return { values, withheld: true };
  const allowed = config ? { value: cup } : Object.hasOwn(fields, row.action) ? fields[row.action as Action] : undefined;
  let withheld = false;
  for (const [key, value] of Object.entries(side)) {
    if (!allowed || !Object.hasOwn(allowed, key)) {
      withheld = true;
      continue;
    }
    const shown = !config && value === null ? t('audit.no_value')
      : !config && value === '' ? t('audit.empty_string') : allowed[key]!(value, t);
    if (typeof shown === 'object') withheld = true;
    const display = typeof shown === 'object' ? shown.text : shown;
    values.set(key, display ?? t('audit.protected'));
  }
  return { values, withheld };
}

export function comparison(row: AdminAction, t: Translate) {
  const before = safeSide(row, row.old_values, t);
  const after = safeSide(row, row.new_values, t);
  const keys = new Set([...before.values.keys(), ...after.values.keys()]);
  return {
    withheld: before.withheld || after.withheld,
    proposed: row.action === 'support_propose_service' || row.action === 'dispute_escalated',
    changes: Array.from(keys, key => ({
      key, label: t('audit.field_' + key),
      before: before.values.get(key) ?? t('audit.missing'),
      after: after.values.get(key) ?? t('audit.missing'),
    })),
  };
}
