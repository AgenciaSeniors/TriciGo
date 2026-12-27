// The price and the booking of a pilot business (TG-445): what goes to the server, and what an answer
// that is lost, a refusal or a server without the functions becomes. The real supabase-js client over a
// fake fetch that plays the server: it keeps one shipment per key, as 00848 does.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient;
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { businessDeliveryService as service, type BusinessParcel } from '../business-delivery.service';

const KEY = '77777777-0000-4000-8000-000000000001';
const parcel: BusinessParcel = {
  pickupId: 'place-1', dropoffAddress: 'Calle 10 #20', recipientName: 'Rosa', recipientPhone: '55550000', description: 'Caja', weightKg: 2,
};
const quoted = { quote_id: 'quote-1', fare_cup: 1185, surge_multiplier: 1, distance_m: 6400, duration_s: 700, expires_at: '2026-12-25T15:00:00Z', enough_funds: true };

let asked: { path: string; body: Record<string, unknown> }[];
let shipments: Map<unknown, string>;
/** The server does its part and the answer does not arrive. */
let loseAnswer: boolean;
let refusal: { status: number; body: unknown } | null;

beforeEach(() => {
  asked = [];
  shipments = new Map();
  loseAnswer = false;
  refusal = null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  client = createClient('https://x.invalid', 'key', {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        const body = JSON.parse(String(init?.body));
        asked.push({ path, body });
        if (refusal) return json(refusal.body, refusal.status);
        if (path === '/functions/v1/quote-business-delivery') {
          if (loseAnswer) throw new TypeError('Network request failed');
          return json(quoted);
        }
        const repeated = shipments.has(body.p_request_key);
        if (!repeated) shipments.set(body.p_request_key, `ride-${shipments.size + 1}`);
        if (loseAnswer) throw new TypeError('Network request failed');
        return json({ ride_id: shipments.get(body.p_request_key), status: 'searching', fare_cup: 1185, repeated });
      },
    },
  });
});

const refused = (details: string, hint: string | null = null) => ({ status: 400, body: { code: 'P0001', message: 'Una frase.', details, hint } });

describe('quote', () => {
  it('sends who, from where, to where and the vehicle, and nothing about the price', async () => {
    expect(await service.quote('biz', 'moto_standard', { lat: 23.13, lng: -82.38 }, { lat: 23.14, lng: -82.36 })).toEqual(quoted);
    expect(asked).toEqual([{ path: '/functions/v1/quote-business-delivery', body: {
      corporate_account_id: 'biz', service_type: 'moto_standard', pickup: { lat: 23.13, lng: -82.38 }, dropoff: { lat: 23.14, lng: -82.36 },
    } }]);
  });

  const quote = () => service.quote('biz', 'moto_standard', { lat: 1, lng: 1 }, { lat: 2, lng: 2 });
  it.each([
    ['a refusal keeps its sentence', { status: 409, body: { error: 'business_not_in_pilot', message: 'Una frase.' } }, { code: 'BUSINESS_NOT_IN_PILOT', message: 'Una frase.', statusCode: 400 }],
    ['so does no route, that can be asked again', { status: 503, body: { error: 'route_unavailable', message: 'Una frase.' } }, { code: 'ROUTE_UNAVAILABLE', statusCode: 400 }],
    ['the session is over', { status: 401, body: { error: 'unauthorized' } }, { code: 'UNAUTHORIZED', statusCode: 401 }],
    ['asked too often', { status: 429, body: { error: 'Too many requests. Try again later.', retryAfterSec: 60 } }, { code: 'RATE_LIMITED', statusCode: 429 }],
    ['a server without the function', { status: 404, body: { code: 'NOT_FOUND', message: 'Requested function was not found' } }, { code: 'BUSINESS_UNAVAILABLE' }],
    ['nor its migration', { status: 503, body: { error: 'quote_unavailable' } }, { code: 'BUSINESS_UNAVAILABLE' }],
    ['a failure of ours', { status: 500, body: { error: 'quote_failed' } }, { code: 'QUOTE_FAILED', statusCode: 500 }],
  ])('%s', async (_, answer, want) => {
    refusal = answer;
    await expect(quote()).rejects.toMatchObject(want);
  });

  it('no connection is no connection', async () => {
    loseAnswer = true;
    await expect(quote()).rejects.toMatchObject({ code: 'NETWORK_ERROR', statusCode: 0 });
  });
});

describe('book', () => {
  it('sends the key, the quote and the parcel: no fare, no distance and no company', async () => {
    expect(await service.book(KEY, 'quote-1', parcel)).toEqual({ ride_id: 'ride-1', status: 'searching', fare_cup: 1185, repeated: false });
    expect(asked).toEqual([{ path: '/rest/v1/rpc/book_business_delivery', body: {
      p_request_key: KEY, p_quote_id: 'quote-1', p_pickup_id: 'place-1', p_dropoff_address: 'Calle 10 #20', p_recipient_name: 'Rosa',
      p_recipient_phone: '55550000', p_description: 'Caja', p_category: null, p_weight_kg: 2, p_length_cm: null, p_width_cm: null,
      p_height_cm: null, p_dropoff_notes: null, p_instructions: null,
    } }]);
  });

  it('the answer got lost: asked again with the same key, it is the same shipment, and the only one', async () => {
    loseAnswer = true;
    await expect(service.book(KEY, 'quote-1', parcel)).rejects.toMatchObject({ code: 'NETWORK_ERROR', statusCode: 0 });
    loseAnswer = false;
    expect(await service.book(KEY, 'quote-2', parcel)).toMatchObject({ ride_id: 'ride-1', repeated: true });
    expect(shipments.size).toBe(1);
    // Never by the ordinary way: it is refused there, and it would be another shipment.
    expect(new Set(asked.map((r) => r.path))).toEqual(new Set(['/rest/v1/rpc/book_business_delivery']));
  });

  it.each([
    ['a refusal keeps its sentence', refused('business_quote_expired'), { code: 'BUSINESS_QUOTE_EXPIRED', message: 'Una frase.', statusCode: 400, details: undefined }],
    ['and what it is about', refused('delivery_details_invalid', 'recipient_phone'), { code: 'DELIVERY_DETAILS_INVALID', details: { about: 'recipient_phone' } }],
    ['one of a rule every ride follows', refused('service_type_inactive'), { code: 'SERVICE_TYPE_INACTIVE', statusCode: 400 }],
    ['too many requests in a minute', { status: 400, body: { code: 'P0001', message: 'ride_rate_limited', details: null, hint: 'Wait' } }, { code: 'RATE_LIMITED', statusCode: 429 }],
    ['a city we are not in', { status: 400, body: { code: 'P0001', message: 'city_not_active', details: null, hint: null } }, { code: 'CITY_NOT_ACTIVE', statusCode: 400 }],
    ['a server without it', { status: 404, body: { code: 'PGRST202', message: 'Could not find the function', details: 'Searched for the function', hint: null } }, { code: 'BUSINESS_UNAVAILABLE' }],
    ['a statement cut half way is not a refusal', { status: 500, body: { code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null } }, { code: 'BUSINESS_BOOKING_FAILED', statusCode: 500 }],
  ])('%s', async (_, answer, want) => {
    refusal = answer;
    await expect(service.book(KEY, 'quote-1', parcel)).rejects.toMatchObject(want);
    expect(shipments.size).toBe(0);
  });
});
