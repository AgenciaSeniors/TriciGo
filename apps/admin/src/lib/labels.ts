/**
 * What the panel prints for a value stored as a code (TG-144). One map per enumeration; each entry
 * is an i18n key of the `admin` namespace and the Spanish text it falls back to. A value no map
 * knows reads "Otro", never the code.
 *
 * Statuses with a color and an icon live in status-registry.ts. To add an enumeration, add its map
 * here with `entries()` and its keys to es, en and pt: labels.test.ts checks both.
 * Why a ride was canceled is not here: that list comes with TG-98 (cancellationReasonText).
 */
import type { PaymentMethod, ServiceTypeSlug, UserLevel, VehicleType } from '@tricigo/types';
import { PICKUP_PROVINCE_UNKNOWN } from '@tricigo/api';
import { CUBA_MUNICIPALITIES, CUBA_PROVINCES, provinceIsoFromValue, provinceValueFromIso, type CampaignCodeStatus } from '@tricigo/utils';

type TFunction = (key: string, options?: { defaultValue?: string }) => string;

export interface LabelEntry {
  key: string;
  fallback: string;
}

/** A map whose keys are `<prefix><value>`. */
function entries<V extends string>(prefix: string, fallbacks: Record<V, string>): Record<V, LabelEntry> {
  return Object.fromEntries(
    Object.entries<string>(fallbacks).map(([value, fallback]) => [value, { key: `${prefix}${value}`, fallback }]),
  ) as Record<V, LabelEntry>;
}

// Covers every PaymentMethod value so mixed/corporate/card rides aren't mislabeled as
// "TriciCoin". stripe/tropipay are both card (legacy rows).
export const PAYMENT_LABEL: Record<PaymentMethod, LabelEntry> = {
  cash: { key: 'rides.payment_cash', fallback: 'Efectivo' },
  tricicoin: { key: 'rides.payment_tricicoin', fallback: 'TriciCoin' },
  mixed: { key: 'rides.payment_mixed', fallback: 'Mixto' },
  corporate: { key: 'rides.payment_corporate', fallback: 'Corporativo' },
  tropipay: { key: 'rides.payment_tropipay', fallback: 'Tarjeta' },
  stripe: { key: 'rides.payment_tropipay', fallback: 'Tarjeta' },
};

/** rides.service_type. A shipment needs ride_mode too: use rideTypeLabel (rideType.ts) for a ride. */
export const SERVICE_TYPE_LABEL: Record<ServiceTypeSlug, LabelEntry> = {
  triciclo_basico: { key: 'rides.type_triciclo', fallback: 'Triciclo' },
  triciclo_premium: { key: 'rides.type_triciclo_premium', fallback: 'Triciclo Premium' },
  triciclo_cargo: { key: 'rides.type_triciclo_cargo', fallback: 'Triciclo de carga' },
  moto_deportiva: { key: 'rides.type_moto_deportiva', fallback: 'Moto Deportiva' },
  moto_standard: { key: 'rides.type_moto', fallback: 'Moto' },
  auto_standard: { key: 'rides.type_auto', fallback: 'Auto' },
  auto_confort: { key: 'rides.type_auto_confort', fallback: 'Confort' },
  mensajeria: { key: 'rides.type_mensajeria', fallback: 'Mensajería' },
  bicicleta_envio: { key: 'rides.type_bicicleta', fallback: 'Bicicleta' },
};

export const VEHICLE_TYPE_LABEL: Record<VehicleType, LabelEntry> = {
  triciclo: { key: 'drivers.type_triciclo', fallback: 'Triciclo' },
  moto: { key: 'drivers.type_moto', fallback: 'Moto' },
  auto: { key: 'drivers.type_auto', fallback: 'Auto' },
  confort: { key: 'drivers.type_confort', fallback: 'Confort' },
  bicicleta: { key: 'drivers.type_bicicleta', fallback: 'Bicicleta' },
};

export const DOC_TYPE_LABEL: Record<string, LabelEntry> = {
  national_id: { key: 'drivers.doc_ci', fallback: 'Carné de identidad' },
  drivers_license: { key: 'drivers.doc_license', fallback: 'Licencia de conducción' },
  vehicle_registration: { key: 'drivers.doc_registration', fallback: 'Matrícula del vehículo' },
  selfie: { key: 'drivers.doc_selfie', fallback: 'Selfie de verificación' },
  vehicle_photo: { key: 'drivers.doc_vehicle_photo', fallback: 'Foto del vehículo' },
  operating_license: { key: 'drivers.doc_operating_license', fallback: 'Licencia operativa' },
};

export const USER_LEVEL_LABEL: Record<UserLevel, LabelEntry> = {
  bronce: { key: 'users.level_bronze', fallback: 'Bronce' },
  plata: { key: 'users.level_silver', fallback: 'Plata' },
  oro: { key: 'users.level_gold', fallback: 'Oro' },
  platino: { key: 'users.level_platinum', fallback: 'Platino' },
  diamante: { key: 'users.level_diamond', fallback: 'Diamante' },
};

/** cuba_pois.tricigo_category, the taxonomy of TRICIGO_CATEGORIES. */
export const POI_CATEGORY_LABEL = entries('labels.poi_category_', {
  hospital: 'Hospital',
  pharmacy: 'Farmacia',
  school: 'Escuela',
  gov: 'Oficina de gobierno',
  hotel: 'Hotel',
  restaurant: 'Restaurante',
  paladar: 'Paladar',
  cafe: 'Cafetería',
  bar: 'Bar',
  supermarket: 'Supermercado',
  shop: 'Tienda',
  bank: 'Banco',
  atm: 'Cajero automático',
  gas_station: 'Gasolinera',
  museum: 'Museo',
  park: 'Parque',
  beach: 'Playa',
  embassy: 'Embajada',
  religion: 'Lugar de culto',
  transport: 'Transporte',
  landmark: 'Lugar emblemático',
  venue: 'Sala de eventos',
  stadium: 'Estadio',
  other: 'Otro',
});

/** Where a place came from (cuba_pois.source). */
export const POI_SOURCE_LABEL = entries('labels.poi_source_', {
  admin: 'Equipo TriciGo',
  osm: 'OpenStreetMap',
  overture: 'Overture Maps',
  foursquare: 'Foursquare',
  merged: 'Varias fuentes',
  wikidata: 'Wikidata',
  crowdsource: 'Sugerencia de usuarios',
  mapbox: 'Mapbox',
});

/** poi_submissions.status. */
export const POI_SUBMISSION_STATUS_LABEL = entries('labels.poi_submission_', {
  pending: 'Pendiente',
  approved: 'Aprobado',
  rejected: 'Rechazado',
  duplicate: 'Duplicado',
});

/** review_tag_definitions.tag_key (00397). */
export const REVIEW_TAG_LABEL = entries('drivers.tag_', {
  clean_vehicle: 'Vehículo limpio',
  great_conversation: 'Gran conversación',
  expert_navigation: 'Navegación experta',
  smooth_driving: 'Manejo suave',
  went_above_and_beyond: 'Fue más allá',
  dirty_vehicle: 'Vehículo sucio',
  unsafe_driving: 'Manejo inseguro',
  rude_behavior: 'Comportamiento grosero',
  wrong_route: 'Ruta incorrecta',
  long_wait: 'Espera larga',
  respectful: 'Respetuoso',
  good_conversation: 'Buena conversación',
  on_time_pickup: 'Puntual en recogida',
  pleasant_ride: 'Viaje agradable',
  rude: 'Grosero',
  left_mess: 'Dejó basura',
  late_pickup: 'Tarde en recogida',
  unsafe_behavior: 'Comportamiento inseguro',
  bad_directions: 'Malas indicaciones',
});

/** Why the code chosen for a campaign cannot go in it (campaignCodeStatus, @tricigo/utils). */
export const CAMPAIGN_CODE_LABEL = entries('campaigns.code_', {
  private: 'Ese código ya no es público. Elige otro o quítalo.',
  pending: 'Ese código espera aprobación. Elige otro o quítalo.',
  paused: 'Ese código está desactivado. Elige otro o quítalo.',
  scheduled: 'Ese código todavía no empieza a la hora del envío. Elige otro o cambia la hora.',
  expired: 'Ese código ya habrá vencido a la hora del envío. Elige otro o cambia la hora.',
  exhausted: 'Ese código no tiene usos disponibles. Elige otro o quítalo.',
} satisfies Record<Exclude<CampaignCodeStatus, 'active'>, string>);

/** campaigns.last_error, for the codes the server writes. Anything else is a technical message. */
export const CAMPAIGN_ERROR_LABEL = entries('campaigns.error_', {
  promo_private: 'No se envió: el código ya no era público.',
  promo_pending: 'No se envió: el código esperaba aprobación.',
  promo_paused: 'No se envió: el código estaba desactivado.',
  promo_scheduled: 'No se envió: el código todavía no empezaba.',
  promo_expired: 'No se envió: el código ya había vencido.',
  promo_exhausted: 'No se envió: el código no tenía usos disponibles.',
  promo_missing: 'No se envió: el código ya no existe.',
  promo_unreadable: 'No se envió: no se pudo comprobar el código.',
  interrupted: 'El envío se cortó a la mitad. Revisa Enviados antes de repetirla.',
});

/** notifications.type, the list of notifications_type_check (00532). */
export const PUSH_TYPE_LABEL = entries('labels.push_type_', {
  ride: 'Viaje',
  ride_offer: 'Oferta de viaje',
  ride_matching: 'Búsqueda de conductor',
  ride_updates: 'Avance del viaje',
  scheduled_ride: 'Viaje programado',
  chat: 'Mensaje del chat',
  proximity: 'Conductor cerca',
  payment: 'Pago',
  wallet_recharge: 'Recarga de saldo',
  wallet_recharge_refund: 'Recarga devuelta',
  wallet_credit: 'Saldo acreditado',
  wallet_debit: 'Saldo descontado',
  wallet_v2_migration: 'Cambio de billetera',
  lost_item: 'Objeto perdido',
  dispute_update: 'Disputa',
  sos: 'SOS',
  delivery: 'Envío',
  system: 'Aviso del sistema',
  promo: 'Promoción',
  announcement: 'Anuncio',
  blog: 'Blog',
  news: 'Noticia',
  campaign: 'Campaña',
  partner_coupon: 'Cupón de lugar aliado',
});

/** users.role. */
export const USER_ROLE_LABEL = entries('users.role_', {
  customer: 'Pasajero',
  driver: 'Conductor',
  admin: 'Administrador',
  super_admin: 'Superadministrador',
  marketing: 'Marketing',
  operator: 'Operador',
});

/** Who suggested a place: the app it came from (poi_submissions.submitter_role). */
export const SUBMITTER_ROLE_LABEL = entries('labels.submitter_', {
  client: 'Pasajero',
  driver: 'Conductor',
});

/** corporate_employees.role. */
export const CORPORATE_ROLE_LABEL = entries('labels.corporate_role_', {
  admin: 'Administrador',
  employee: 'Empleado',
});

/** admin_actions.action: every value the migrations, the services and the Edge Functions write. */
export const AUDIT_ACTION_LABEL = entries('audit.action_', {
  vehicle_no_plate: 'Marcó vehículo sin chapa',
  approve_vehicle: 'Aprobó vehículo',
  confirm_vehicle_plate: 'Confirmó chapa del vehículo',
  reject_vehicle: 'Rechazó vehículo',
  approve_vehicle_sport: 'Aprobó moto deportiva',
  reject_vehicle_sport: 'Rechazó moto deportiva',
  approve_driver: 'Aprobó conductor',
  reject_driver: 'Rechazó conductor',
  suspend_driver: 'Suspendió conductor',
  auto_approve_driver: 'Aprobación automática de conductor',
  log_driver_outreach: 'Registró contacto con conductor',
  verify_document: 'Aprobó documento',
  reject_document: 'Rechazó documento',
  reopen_document: 'Reabrió revisión de documento',
  upload_driver_document: 'Subió documento de conductor',
  grant_grace_trips: 'Dio viajes de gracia',
  approve_redemption: 'Aprobó retiro',
  reject_redemption: 'Rechazó retiro',
  approve_recharge: 'Aprobó recarga',
  reject_recharge: 'Rechazó recarga',
  adjust_wallet: 'Ajustó saldo',
  freeze_wallet: 'Congeló billetera',
  unfreeze_wallet: 'Descongeló billetera',
  send_gift: 'Envió regalo',
  send_gift_on_behalf: 'Envió regalo en nombre de un usuario',
  reverse_gift: 'Revirtió regalo',
  auto_fail_tropipay: 'Pago vencido marcado como fallido',
  cancel_ride: 'Canceló viaje',
  support_offer_ride: 'Ofreció viaje a un conductor',
  support_assign_ride: 'Asignó viaje a un conductor',
  support_change_service: 'Cambió tipo de servicio',
  support_propose_service: 'Propuso otro tipo de servicio',
  support_release_ride: 'Liberó viaje para otro conductor',
  support_advance_ride: 'Avanzó estado del viaje',
  support_complete_ride: 'Completó viaje',
  support_take_ride: 'Tomó viaje para asistirlo',
  support_shift_on: 'Inició turno de soporte',
  support_shift_off: 'Terminó turno de soporte',
  support_shift_number: 'Cambió su número de soporte',
  support_shift_auto_off: 'Turno de soporte cerrado por inactividad',
  missed_rider_contacted: 'Contactó a pasajero sin conductor',
  incident_investigating: 'Pasó incidente a investigación',
  incident_resolved: 'Resolvió incidente',
  incident_dismissed: 'Descartó incidente',
  auto_close_incident: 'Cierre automático de incidente',
  ticket_reply: 'Respondió ticket',
  ticket_status: 'Cambió estado de ticket',
  lost_item_notes: 'Anotó en objeto perdido',
  lost_item_closed: 'Cerró objeto perdido',
  dispute_taken: 'Tomó disputa',
  dispute_notes: 'Anotó en disputa',
  dispute_resolved: 'Resolvió disputa',
  dispute_escalated: 'Escaló disputa',
  dispute_escalation_refunded: 'Pagó reembolso de disputa',
  hide_review: 'Ocultó reseña',
  show_review: 'Mostró reseña',
  resolve_fraud_alert: 'Resolvió alerta de fraude',
  auto_resolve_fraud: 'Cierre automático de alerta de fraude',
  collusion_dismiss: 'Descartó caso de cancelaciones',
  collusion_warning: 'Envió aviso por cancelaciones',
  collusion_reputation: 'Bajó reputación por cancelaciones',
  collusion_reversed: 'Revirtió sanción por cancelaciones',
  review_driver_cancellation: 'Revisó cancelación de conductor',
  block_user: 'Bloqueó usuario',
  unblock_user: 'Desbloqueó usuario',
  set_user_level: 'Cambió nivel de usuario',
  promote_user_role: 'Cambió rol de usuario',
  delete_pending_account: 'Eliminó cuenta incompleta',
  team_invite_created: 'Invitó al equipo',
  team_invite_resent: 'Reenvió invitación al equipo',
  team_invite_canceled: 'Canceló invitación al equipo',
  team_invite_accepted: 'Aceptó invitación al equipo',
  team_role_changed: 'Cambió rol en el equipo',
  team_member_removed: 'Quitó acceso al panel',
  approve_corporate: 'Aprobó empresa',
  reject_corporate: 'Rechazó empresa',
  suspend_corporate: 'Suspendió empresa',
  reactivate_corporate: 'Reactivó empresa',
  set_corporate_commission: 'Cambió comisión de empresa',
  approve_fleet_member: 'Aprobó conductor de flota',
  reject_fleet_member: 'Rechazó conductor de flota',
  moto_deportiva_switch: 'Activó o desactivó Moto Deportiva',
  moto_deportiva_add_pilot: 'Agregó piloto de Moto Deportiva',
  moto_deportiva_remove_pilot: 'Quitó piloto de Moto Deportiva',
  moto_deportiva_remove_subscriber: 'Quitó suscrito a Moto Deportiva',
  insert_platform_config: 'Agregó ajuste de plataforma',
  update_platform_config: 'Cambió ajuste de plataforma',
  delete_platform_config: 'Eliminó ajuste de plataforma',
  insert_feature_flag: 'Agregó un interruptor',
  update_feature_flag: 'Cambió un interruptor',
  delete_feature_flag: 'Eliminó un interruptor',
  update_cms_content: 'Editó contenido',
  update_signup_driver_bonus: 'Cambió bono de código de origen',
});

/** admin_actions.target_type. */
export const AUDIT_TARGET_LABEL = entries('audit.target_', {
  vehicle: 'Vehículo',
  driver_profile: 'Conductor',
  driver_document: 'Documento',
  user: 'Usuario',
  wallet_account: 'Billetera',
  wallet_redemption: 'Retiro',
  wallet_recharge_request: 'Recarga',
  wallet_transfer: 'Transferencia',
  incident_report: 'Incidente',
  ride: 'Viaje',
  ride_dispute: 'Disputa',
  support_ticket: 'Ticket de soporte',
  support_staff: 'Turno de soporte',
  lost_item: 'Objeto perdido',
  review: 'Reseña',
  fraud_alert: 'Alerta de fraude',
  cancellation_review: 'Caso de cancelaciones',
  driver_cancellation: 'Cancelación de conductor',
  corporate_account: 'Empresa',
  fleet_member: 'Conductor de flota',
  team_invitation: 'Invitación al equipo',
  acquisition_code: 'Código de origen',
  service_type: 'Tipo de servicio',
  platform_config: 'Ajuste de plataforma',
  feature_flag: 'Interruptor de función',
  cms_content: 'Contenido',
});

/** fraud_alerts.alert_type. */
export const FRAUD_TYPE_LABEL = entries('fraud.type_', {
  unusual_transfer: 'Transferencias inusuales',
  rapid_recharges: 'Recargas rápidas',
  suspicious_cancellations: 'Cancelaciones sospechosas',
  velocity_anomaly: 'Anomalía de velocidad',
});

/** The numbers check_fraud_signals (00013) stores in fraud_alerts.details. */
export const FRAUD_DETAIL_LABEL = entries('labels.fraud_detail_', {
  transfers_last_hour: 'Transferencias en la última hora',
  recharges_last_day: 'Recargas en el último día',
  total_rides: 'Viajes',
  cancellation_count: 'Cancelaciones',
  cancellation_rate: 'Porcentaje de cancelación',
});

/** Severity of fraud alerts. */
export const SEVERITY_LABEL = entries('fraud.severity_', {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta',
  critical: 'Crítica',
});

/** driver_churn_risk.risk_level. */
export const RISK_LEVEL_LABEL = entries('panel_view.risk_', {
  low: 'Bajo',
  medium: 'Medio',
  high: 'Alto',
});

/** cancellation_reviews.status. */
export const COLLUSION_STATUS_LABEL = entries('cancellations.status_', {
  pending: 'Pendiente',
  reviewed: 'Revisado',
  sanctioned: 'Sancionado',
  dismissed: 'Descartado',
});

/** cancellation_reviews.sanction_type. */
export const COLLUSION_SANCTION_LABEL = entries('cancellations.sanction_', {
  warning: 'Aviso enviado',
  reputation: 'Reputación bajada',
});

/** rides.driver_gps_status. */
export const GPS_STATUS_LABEL = entries('labels.gps_', {
  healthy: 'funciona',
  unavailable: 'sin señal',
  rider_consented: 'sin señal, el pasajero confirmó',
  resolved: 'recuperado',
});

/** How good an offer was for the driver (ProfitTier in IncomingRideCard). */
export const PROFIT_LEVEL_LABEL = entries('labels.profit_', {
  great: 'Muy buena',
  good: 'Buena',
  short: 'Baja',
});

/** driver_score_events.event_type (update_driver_score, 00412). */
export const SCORE_EVENT_LABEL = entries('labels.score_event_', {
  ride_completed: 'Viaje completado',
  '5_star_rating': 'Reseña de 5 estrellas',
  '4_star_rating': 'Reseña de 4 estrellas',
  '3_star_rating': 'Reseña de 3 estrellas',
  '2_star_rating': 'Reseña de 2 estrellas',
  '1_star_rating': 'Reseña de 1 estrella',
  cancel_by_driver: 'Canceló un viaje',
  sos_report: 'Reporte de SOS',
  tip_received: 'Recibió propina',
  ride_declined: 'Rechazó un viaje',
  consecutive_completions_5: '5 viajes completados seguidos',
  admin_adjustment: 'Ajuste del equipo',
});

/** selfie_checks.status. */
export const SELFIE_STATUS_LABEL = entries('labels.selfie_', {
  pending: 'Pendiente',
  processing: 'En proceso',
  passed: 'Aprobada',
  failed: 'Rechazada',
  expired: 'Vencida',
});

/** The condition sync-weather derives from the weather code. */
export const WEATHER_CONDITION_LABEL = entries('labels.weather_', {
  clear: 'Sin lluvia',
  clouds: 'Nublado',
  drizzle: 'Llovizna',
  rain: 'Lluvia',
  heavy_rain: 'Lluvia fuerte',
  storm: 'Tormenta',
  extreme: 'Tiempo extremo',
  cold: 'Frío extremo',
  disabled: 'Recargo desactivado',
  unknown: 'Sin datos',
});

/** incident_reports.type. */
export const INCIDENT_TYPE_LABEL = entries('incidents.type_', {
  sos: 'SOS',
  safety_concern: 'Problema de seguridad',
  payment_dispute: 'Problema de pago',
  vehicle_issue: 'Problema con el vehículo',
  driver_behavior: 'Conducta del conductor',
  passenger_behavior: 'Conducta del pasajero',
  review_abuse: 'Reseña denunciada',
});

/** pricing_experiments.status. */
export const EXPERIMENT_STATUS_LABEL = entries('labels.experiment_', {
  draft: 'Borrador',
  active: 'Activo',
  paused: 'Pausado',
  completed: 'Terminado',
});

/** The English sky descriptions OpenWeather and wttr.in send with a rainless day, spaces as underscores. */
export const WEATHER_DESCRIPTION_LABEL = entries('labels.sky_', {
  clear_sky: 'Cielo despejado',
  clear: 'Cielo despejado',
  sunny: 'Soleado',
  few_clouds: 'Pocas nubes',
  scattered_clouds: 'Nubes dispersas',
  broken_clouds: 'Muy nublado',
  overcast_clouds: 'Cielo cubierto',
  partly_cloudy: 'Parcialmente nublado',
  cloudy: 'Nublado',
  overcast: 'Cielo cubierto',
  mist: 'Neblina',
  fog: 'Niebla',
  haze: 'Bruma',
  smoke: 'Humo',
  dust: 'Polvo',
});

/** What a value without a label reads. */
export function otherLabel(t: TFunction): string {
  return t('labels.other', { defaultValue: 'Otro' });
}

/** The label of a stored value: "—" when there is none, "Otro" when the map does not know it. */
export function labelFor(
  t: TFunction,
  map: Readonly<Record<string, LabelEntry>>,
  value: string | null | undefined,
): string {
  if (!value) return '—';
  const entry = Object.hasOwn(map, value) ? map[value] : undefined;
  return entry ? t(entry.key, { defaultValue: entry.fallback }) : otherLabel(t);
}

const PROVINCE_NAME = new Map(CUBA_PROVINCES.map((o) => [o.value, o.label]));
const MUNICIPALITY_NAME = new Map(Object.values(CUBA_MUNICIPALITIES).flat().map((o) => [o.value, o.label]));

/** Places store a slug (`arroyo_naranjo`) or the name somebody typed, which is already readable. */
function geoLabel(t: TFunction, names: Map<string, string>, value: string | null | undefined): string {
  if (!value) return '—';
  return names.get(value) ?? (value.includes('_') ? otherLabel(t) : value);
}

export function provinceLabel(t: TFunction, value: string | null | undefined): string {
  return geoLabel(t, PROVINCE_NAME, value);
}

/** The 16 provinces as a pickup stores them (the ISO code), then «Desconocida» (00798). */
export function pickupProvinceOptions(t: TFunction): Array<{ value: string; label: string }> {
  return provinceOptions((iso) => pickupProvinceLabel(t, iso));
}

/** The same options for a list of rides, where the last one is «Sin provincia» (00880). */
export function rideProvinceOptions(t: TFunction): Array<{ value: string; label: string }> {
  return provinceOptions((iso) => rideProvinceLabel(t, iso));
}

function provinceOptions(label: (iso: string) => string): Array<{ value: string; label: string }> {
  return [...CUBA_PROVINCES.map((p) => provinceIsoFromValue(p.value)!), PICKUP_PROVINCE_UNKNOWN]
    .map((value) => ({ value, label: label(value) }));
}

/** The province of a person's last pickup: unknown also means that they never asked for a ride. */
export function pickupProvinceLabel(t: TFunction, iso: string | null | undefined): string {
  if (!iso) return '—';
  if (iso === PICKUP_PROVINCE_UNKNOWN) return t('campaigns.province_unknown', { defaultValue: 'Desconocida (sin pedidos)' });
  const value = provinceValueFromIso(iso);
  return value ? provinceLabel(t, value) : otherLabel(t);
}

/** The province of a ride: unknown is a pickup outside the 16. «—» when the base does not say it yet. */
export function rideProvinceLabel(t: TFunction, iso: string | null | undefined): string {
  return iso === PICKUP_PROVINCE_UNKNOWN ? t('rides.province_none', { defaultValue: 'Sin provincia' }) : pickupProvinceLabel(t, iso);
}

export function municipalityLabel(t: TFunction, value: string | null | undefined): string {
  return geoLabel(t, MUNICIPALITY_NAME, value);
}

/**
 * For the text inputs of a form: the name of a stored slug, and anything else untouched. The form
 * keeps the stored value, so saving without editing the field does not rewrite it.
 */
export function geoInputValue(kind: 'province' | 'municipality', value: string | null | undefined): string {
  const names = kind === 'province' ? PROVINCE_NAME : MUNICIPALITY_NAME;
  return value ? names.get(value) ?? value : '';
}

/** "Viajes: 20 · Cancelaciones: 12": the numbers behind a fraud alert, instead of its JSON. */
export function fraudDetailText(t: TFunction, details: Record<string, unknown> | null | undefined): string {
  const pairs = Object.entries(details ?? {}).filter(([, v]) => typeof v === 'number' || typeof v === 'string');
  if (pairs.length === 0) return '—';
  const known = pairs.filter(([k]) => Object.hasOwn(FRAUD_DETAIL_LABEL, k));
  if (known.length === 0) return otherLabel(t);
  return known
    .map(([k, v]) => `${labelFor(t, FRAUD_DETAIL_LABEL, k)}: ${String(v)}${k === 'cancellation_rate' ? '%' : ''}`)
    .join(' · ');
}

/**
 * The weather now. sync-weather stores our own condition and the provider's English sentence
 * ("few clouds"): the sentence says more on a day without rain, the condition covers the rest.
 */
export function weatherLabel(t: TFunction, condition: string, description: string): string {
  const sky = description.trim().toLowerCase().replace(/\s+/g, '_');
  return condition === 'clear' && Object.hasOwn(WEATHER_DESCRIPTION_LABEL, sky)
    ? labelFor(t, WEATHER_DESCRIPTION_LABEL, sky)
    : labelFor(t, WEATHER_CONDITION_LABEL, condition);
}
