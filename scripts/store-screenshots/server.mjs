// The server of the store pictures: it answers for Supabase with invented people and trips, and with the
// real fares of Havana (read on 2026-12-25). Nothing here reaches production.
export const NOW = Date.parse('2026-12-28T14:24:00Z'); // 10:24 in Havana, a Monday
const ago = (minutes) => new Date(NOW - minutes * 6e4).toISOString();
const HOUR = 60;
const DAY = 24 * HOUR;

export const PLACES = {
  capitolio: { lat: 23.1352, lng: -82.3597, address: 'El Capitolio, Paseo del Prado' },
  nacional: { lat: 23.1431, lng: -82.3822, address: 'Hotel Nacional, Calle 21 y O' },
  coppelia: { lat: 23.1396, lng: -82.3828, address: 'Coppelia, Calle 23 y L' },
  almacenes: { lat: 23.1337, lng: -82.3487, address: 'Almacenes San José, La Habana Vieja' },
  fabrica: { lat: 23.1277, lng: -82.4097, address: 'Fábrica de Arte, Calle 26 y 11' },
  plaza: { lat: 23.1225, lng: -82.3848, address: 'Plaza de la Revolución' },
  central: { lat: 23.1374, lng: -82.3588, address: 'Parque Central, Paseo del Prado' },
};

export const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'María Pérez', role: 'customer', level: 'plata' };
export const DRIVER = { id: '66666666-6666-4666-8666-666666666666', phone: '+5350000002', full_name: 'Carlos Hernández', role: 'driver', level: 'oro' };
const PROFILE = '55555555-5555-4555-8555-555555555555';
const VEHICLE = '77777777-7777-4777-8777-777777777777';
const person = (p) => ({ ...p, is_active: true, is_test: true, email: null, avatar_url: null, preferred_language: 'es', created_at: ago(120 * DAY), marketing_opt_in: false, total_rides: 24, sms_notifications_enabled: false });

const service = (slug, name_es, name_en, min, base, km, min_rate, seats) => ({ id: slug, slug, name_es, name_en, is_active: true, max_passengers: seats, min_fare_cup: min, base_fare_cup: base, per_km_rate_cup: km, per_minute_rate_cup: min_rate, free_wait_minutes: 5, per_wait_minute_rate_cup: 116 });
const services = [
  service('triciclo_basico', 'Triciclo', 'Tricycle', 1684, 1020, 501, 0, 4),
  service('moto_standard', 'Moto', 'Motorcycle', 781, 0, 403, 0, 1),
  service('auto_standard', 'Auto', 'Car', 1953, 290, 1158, 0, 4),
  service('auto_confort', 'Confort', 'Comfort', 2533, 1889, 1602, 0, 4),
  service('mensajeria', 'Mensajería', 'Delivery', 2568, 571, 499, 43, 0),
];
const rule = (service_type, min, base, km, minute) => ({ id: service_type, service_type, city_id: null, zone_id: null, is_active: true, day_of_week: null, derived_from: null, time_window_start: '06:00:00', time_window_end: '12:00:00', min_fare_cup: min, base_fare_cup: base, per_km_rate_cup: km, per_minute_rate_cup: minute, per_wait_minute_rate_cup: 97 });
const rules = [
  rule('triciclo_basico', 1684, 251, 572, 29),
  rule('moto_standard', 781, 0, 340, 19),
  rule('auto_standard', 1953, 232, 1038, 38),
  rule('auto_confort', 2533, 296, 1347, 54),
];

let next = 0;
const uuid = () => `44444444-4444-4444-8444-${String((next += 1)).padStart(12, '0')}`;
/** A trip as the table `rides` returns it. */
export function ride(from, to, over = {}) {
  const a = PLACES[from];
  const b = PLACES[to];
  return {
    id: uuid(), customer_id: RIDER.id, driver_id: PROFILE, vehicle_id: VEHICLE, status: 'completed', service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
    pickup_address: a.address, pickup_lat: a.lat, pickup_lng: a.lng, pickup_location: { latitude: a.lat, longitude: a.lng }, pickup_notes: null,
    dropoff_address: b.address, dropoff_lat: b.lat, dropoff_lng: b.lng, dropoff_location: { latitude: b.lat, longitude: b.lng }, dropoff_notes: null,
    estimated_fare_cup: 2800, final_fare_cup: 2800, estimated_fare_trc: 2800, final_fare_trc: 2800, discount_amount_cup: 0, surge_multiplier: 1, wait_time_charge_cup: 0, tip_amount: 0,
    estimated_distance_m: 3900, actual_distance_m: 3900, estimated_duration_s: 840, actual_duration_s: 840,
    created_at: ago(DAY), accepted_at: ago(DAY - 1), driver_arrived_at: ago(DAY - 5), pickup_at: ago(DAY - 7), completed_at: ago(DAY - 21), canceled_at: null,
    is_scheduled: false, scheduled_at: null, share_token: null, is_split: false, fare_raise_cup: 0, version: 1, search_started_at: null, corporate_account_id: null, cancellation_reason: null,
    ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: Math.round((over.final_fare_cup ?? 2800) * 0.15) }],
    ...over,
  };
}
const past = (from, to, minutes, over) => ride(from, to, { created_at: ago(minutes), accepted_at: ago(minutes - 1), driver_arrived_at: ago(minutes - 5), pickup_at: ago(minutes - 7), completed_at: ago(minutes - 21), ...over });
const paid = (cup) => ({ estimated_fare_cup: cup, final_fare_cup: cup, estimated_fare_trc: cup, final_fare_trc: cup });

const history = [
  past('capitolio', 'coppelia', 100, { ...paid(2690) }),
  past('fabrica', 'almacenes', DAY + 9 * HOUR, { ...paid(3120), service_type: 'moto_standard', payment_method: 'tricicoin' }),
  past('plaza', 'nacional', 3 * DAY, { ...paid(3860), service_type: 'auto_standard' }),
  past('almacenes', 'fabrica', 5 * DAY, { ...paid(4940), payment_method: 'tricicoin' }),
];
const driverDay = [
  past('capitolio', 'coppelia', 45, paid(2690)),
  past('almacenes', 'nacional', 95, { ...paid(3310), payment_method: 'tricicoin' }),
  past('coppelia', 'fabrica', 150, paid(2920)),
  past('plaza', 'capitolio', 210, paid(2540)),
];
const driverWeek = [1, 2, 3, 4, 5, 6].flatMap((d) => [
  past('nacional', 'capitolio', d * DAY + 60, paid(2480 + d * 90)),
  past('capitolio', 'fabrica', d * DAY + 180, { ...paid(4300 - d * 70), payment_method: d % 2 ? 'cash' : 'tricicoin' }),
  past('coppelia', 'plaza', d * DAY + 300, paid(2100 + d * 60)),
]);

const vehicle = { id: VEHICLE, driver_id: PROFILE, vehicle_type: 'triciclo', type: 'triciclo', make: 'Triciclo', model: 'Eléctrico', year: 2024, color: 'Naranja', plate_number: 'P000214', has_plate: true, capacity: 4, photo_url: null, is_active: true, accepts_cargo: true, review_status: 'approved', removed_at: null, cargo_categories: ['documents', 'food', 'small_package'], created_at: ago(90 * DAY) };
const profile = (over) => ({
  id: PROFILE, user_id: DRIVER.id, status: 'approved', is_online: true, is_financially_eligible: true, cargo_only: false, rating_avg: 4.9, total_rides: 214, total_rides_completed: 214, acceptance_rate: 96, completion_rate: 98, match_score: 82,
  current_location: null, current_heading: 60, last_heartbeat_at: ago(0), approved_at: ago(80 * DAY), created_at: ago(90 * DAY), auto_offline_at: null, preferences: {}, terms_accepted_at: ago(90 * DAY), vehicles: [vehicle], users: person(DRIVER), user: person(DRIVER), ...over,
});

const money = (account, balance) => ({ id: `w-${account}`, account_type: account, balance, held_balance: 0, currency: 'CUP', is_active: true, balance_usd_cents: null, anchor_usd_cents: null, unbacked_cup: 0 });
/** One line of the wallet: [minutes ago, kind, signed amount]. */
const movements = (account, lines) => lines.map(([minutes, kind, amount, txn_type = kind], i) => ({ account_id: `w-${account}`, account_type: account, transaction_id: `m${i}`, created_at: ago(minutes), txn_type, txn_status: 'posted', reference_category: null, kind, net_amount: amount, leg_amounts: [amount], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null, has_more: false }));
const WALLETS = {
  client: { type: 'customer_cash', balance: 12500, earned: 25000, spent: 12500, lines: [[DAY + 9 * HOUR, 'ride', -3120, 'ride_payment'], [2 * DAY, 'recharge', 10000], [5 * DAY, 'ride', -4940, 'ride_payment'], [6 * DAY, 'gift', 2000], [9 * DAY, 'recharge', 5000]] },
  driver: { type: 'tricicoin', balance: 18400, earned: 31200, spent: 12800, lines: [[45, 'commission', -404], [95, 'ride', 2814, 'ride_payment'], [150, 'commission', -438], [210, 'commission', -381], [DAY, 'recharge', 10000], [DAY + 180, 'commission', -630]] },
};

/** What each app reads, by table and by function. A scene changes what it needs. */
export function world(app, over = {}) {
  const me = { ...(app === 'client' ? RIDER : DRIVER), ...('phone' in over ? { phone: over.phone } : null) };
  const purse = WALLETS[app];
  const trips = (app === 'client' ? history : [...driverDay, ...driverWeek]).slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
  const tables = {
    users: [person(me)],
    service_type_configs: services,
    pricing_rules: rules,
    exchange_rates: [{ id: 'x', usd_cup_rate: 970, source: 'eltoque_api', is_current: true, fetched_at: ago(20), created_at: ago(20) }],
    feature_flags: ['scheduled_rides_enabled', 'notification_center_enabled', 'ride_preferences_enabled', 'referral_program_enabled', 'lost_and_found_enabled'].map((key) => ({ key, value: true })),
    platform_config: [['commission_rate', 0.15], ['max_billable_wait_minutes', 20], ['guest_rides_enabled', false], ['fare_raise_enabled', false], ['bicicleta_public', false]].map(([key, value]) => ({ key, value })),
    home_announcements: [{ id: 'a1', title_es: 'Manda paquetes puerta a puerta', body_es: 'Mensajería con seguimiento en vivo y código de entrega para tu destinatario.', image_url: 'http://localhost:8490/announcement.webp', cta_label_es: 'Enviar paquete', cta_url: '/(tabs)?service=mensajeria', is_active: true, priority: 20, created_at: ago(20 * DAY), starts_at: null, ends_at: null, city_id: null }],
    customer_profiles: [{ id: 'c1', user_id: RIDER.id, rating_avg: 5, saved_locations: [{ id: 's1', label: 'Casa', kind: 'home', address: 'Calle 12 e/ 23 y 25, Vedado', latitude: 23.1305, longitude: -82.3995 }, { id: 's2', label: 'Trabajo', kind: 'work', address: 'Obispo e/ Cuba y Aguiar, La Habana Vieja', latitude: 23.1392, longitude: -82.3527 }] }],
    driver_profiles: [profile(over.profile)],
    vehicles: [vehicle],
    wallet_accounts: app === 'client' ? [{ ...money('customer_cash', 12500), user_id: me.id }] : [{ ...money('tricicoin', 18400), user_id: me.id }],
    rides: (q) => {
      const states = /status=in\.\(([^)]*)\)/.exec(q)?.[1].split(',') ?? /status=eq\.(\w+)/.exec(q)?.[1].split(',');
      const id = /[?&]id=eq\.([\w-]+)/.exec(`?${q}`)?.[1];
      const all = [...(over.active ? [over.active] : []), ...trips];
      if (id) return all.filter((r) => r.id === id);
      const from = /completed_at=gte\.([^&]+)/.exec(q)?.[1];
      const to = /completed_at=lt[e]?\.([^&]+)/.exec(q)?.[1];
      return all.filter((r) => (!states || states.includes(r.status)) && (!from || r.completed_at >= from) && (!to || r.completed_at <= to));
    },
    ...over.tables,
  };
  const rpcs = {
    get_weather_surge: 1, count_online_drivers: 0, get_nearest_cross_streets: [{ main_street: 'Paseo del Prado', cross_streets: ['San Martín', 'San José'], municipality: 'La Habana Vieja' }], lookup_nearest_poi_ranked: [], get_destination_suggestions: [], find_nearby_vehicles: [], get_active_promotions: [], get_popular_locations: [], get_popular_locations_nearby: [], get_demand_hotspots: [],
    get_cargo_vehicle_caps: [['moto', 20], ['triciclo', 150], ['auto', 80], ['confort', 80]].map(([vehicle_type, max_weight_kg]) => ({ vehicle_type, max_weight_kg, max_length_cm: 100, max_width_cm: 60, max_height_cm: 60, accepted_categories: ['documentos', 'comida', 'paquete_pequeno', 'paquete_grande', 'fragil'], available_count: 6 })),
    get_wallet_summary: () => [{ available_balance: purse.balance, held_balance: 0, total_earned: purse.earned, total_spent: purse.spent, currency: 'TRC', account_id: `w-${purse.type}` }],
    get_my_wallet_movements: () => movements(purse.type, purse.lines),
    get_my_wallet_history_accounts: [{ account_id: `w-${purse.type}`, account_type: purse.type, is_active: true, is_historical: false, has_history: true }],
    get_my_month_ride_value: [{ month_start: '2026-12-01', ride_count: 9, total_fare_cup: 27300 }],
    ensure_wallet_account: `w-${purse.type}`,
    get_assigned_driver_info: [{ user_id: DRIVER.id, rating_avg: 4.9, total_rides_completed: 214 }],
    get_ride_party_profiles: [{ driver_id: PROFILE, driver_name: DRIVER.full_name, driver_avatar_url: null, driver_rating: 4.9, rider_name: RIDER.full_name, rider_avatar_url: null, rider_rating: 5, customer_name: RIDER.full_name }],
    get_ride_contact_info: [{ rider_phone: RIDER.phone, driver_phone: DRIVER.phone }],
    get_review_summary: { user_id: DRIVER.id, average_rating: 4.9, total_reviews: 168, rating_distribution: { 1: 0, 2: 1, 3: 2, 4: 12, 5: 153 }, top_tags: [] }, get_review_tag_summary: [],
    get_ride_waypoints_with_coords: [], get_my_email_status: null, get_my_offer_pause: null,
    get_moto_deportiva_status: { status: 'hidden', waiting: 0 }, get_zone_fare_minimums: [], preview_stops_surcharge: 0, bicycles_supported: false,
    ...over.rpcs,
  };
  return { me, tables, rpcs };
}

export { person, profile, vehicle, ago, uuid, DAY, HOUR, PROFILE, VEHICLE };
