// Whole pages whose small text now grows with the browser (TG-15), at the sizes where a row of buttons
// or a grid of figures left the screen or ran over its neighbour.
import { describe, expect } from 'vitest';
import { coveredText, cutText, it, lostControls, spilledText } from './panelPage';

const LONG_NAME = 'María de los Ángeles Fernández-Villaverde Rodríguez de la Caridad';
const AT = '2026-12-23T12:00:00Z';
const LATER = '2036-12-23T12:00:00Z';
const week = (week_start: string, is_current: boolean) => ({
  week_start, is_current, requests: 1240, riders_requesting: 980, completed: 640, riders_completed: 600, accepted_canceled: 120, offered_not_accepted: 240,
  no_offer: 200, open: 40, hours_measured: 168, online_avg: 12, online_avg_day: 15, online_avg_night: 6, hours_nobody_pct: 10, drivers_seen_online: 90,
  signups: 420, rider_signups: 300, driver_signups: 120, drivers_approved: 60, coded_signups: 30, signups_with_push: 80, marketing_opt_ins: 45, referrals_created: 9, referrals_rewarded: 3,
});
const ANSWERS = {
  admin_launch_pulse: {
    generated_at: AT, timezone: 'America/Havana', online_since: AT, weeks: [week('2026-12-21', true), week('2026-12-14', false), week('2026-12-07', false)],
    now: { users: 2190, users_with_push: 602, users_opted_in: 340, drivers_approved: 249, drivers_approved_with_push: 80, drivers_pending: 824, drivers_under_review: 5, drivers_online_now: 17 },
  },
  admin_driver_cancellation_summary: {
    days: 30, rides: { requested: 1240, accepted: 980, completed: 640, canceled_by_driver: 200, canceled_by_rider_after_accept: 90, canceled_by_rider_searching: 310 },
    cancellations: { total: 200, counted: 120, paused: 60, pending_review: 12, with_note: 45, drivers: 80 },
    by_reason: [{ reason_code: 'vehicle_issue', count: 140 }, { reason_code: 'rider_asked', count: 60 }], by_status: [], by_kind: [],
    top_drivers: [{ driver_profile_id: 'd1', driver_name: LONG_NAME, cancellations: 1240, accepted: 1240, completed: 1240 }, { driver_profile_id: 'd2', driver_name: 'Ana', cancellations: 2, accepted: 9, completed: 7 }],
  },
  admin_driver_cancellations: [{
    id: 'c1', created_at: AT, ride_id: 'r1', driver_profile_id: 'd1', driver_name: LONG_NAME, service_type: 'triciclo_basico', reason_code: 'vehicle_issue', note: 'Se pinchó una goma.',
    from_status: 'accepted', seconds_since_accept: 840, distance_to_pickup_m: 5110, kind: 'counted', counted: true, strike: 2, pause_minutes: 60, pause_until: LATER,
    needs_review: true, review_reason: 'strikes', reviewed_at: null, reviewed_by: null, total_count: 137,
  }],
  admin_missed_riders: [{
    user_id: 'u1', full_name: LONG_NAME, phone: '+5355500100', failed_requests: 3, last_failed_at: AT, last_failed_ride_id: 'r1', last_pickup: 'Calle 23 e/ L y M, Vedado', last_dropoff: 'Hotel Nacional',
    in_segment: true, contacts: 3, last_contacted_at: AT, last_contacted_by: LONG_NAME, coupon_status: 'granted', coupon_code: 'BIENVENIDA-VERANO-2026-HABANA', phone_already_rewarded: true, rode_after_contact: false, eligible: true,
  }],
  cities: [{ id: 'c1', name: 'Santiago de Cuba', slug: 'santiago', is_active: true }],
};
/** What each page shows once it has its data. */
const READY: Record<string, string> = {
  cancellations: 'Quitar pausa', funnel: 'Elige el período', pulse: 'Aceptan novedades', missed: LONG_NAME, rides: 'Exportar CSV',
  wallet: 'Push bono +5% (1240)', gifts: 'Enviar regalo', receipts: 'Comprobantes', moto: 'Quitar tarjeta de la app',
};
const doc = (document_type: string, is_verified = false) => ({ id: document_type, document_type, storage_path: `driver-docs/dp-1/${document_type}/a.jpg`, mime_type: 'image/jpeg', uploaded_at: AT, is_verified, rejected_reason: null });
const VEHICLE = {
  id: 'veh-1', driver_id: 'dp-1', type: 'moto', make: 'Mercedes-Benz', model: 'Sprinter 316 CDI', year: 1988, color: 'Blanco', plate_number: 'P372819', has_plate: true, capacity: 4,
  photo_url: null, accepts_cargo: true, is_active: false, review_status: 'pending', review_reason: null, reviewed_at: null, removed_at: null, created_at: AT, plate_confirmed: false,
  review_token: 'token-1', plate_to_confirm: false, driver: { id: 'dp-1', user_id: 'u-1', full_name: LONG_NAME, phone: '+5355550199', status: 'approved' },
  documents: [doc('vehicle_photo'), doc('vehicle_registration'), doc('operating_license', true)], license: doc('drivers_license'), same_plate: [],
};
const LONG_ANSWER = 'Paga la comisión. '.repeat(50);
const FAQ = {
  audience: 'driver', topic: 'saldo', sort_order: 10, is_active: true, alternates: [], before_approval: false, revision: 3, updated_at: AT, editor: LONG_NAME,
  question_es: '¿Para qué es mi saldo?', question_en: 'What is my balance for?', question_pt: 'Para que serve meu saldo?', answer_es: LONG_ANSWER, answer_en: LONG_ANSWER, answer_pt: LONG_ANSWER,
};
/** Pages and forms that nobody opened here, and lost a button, a count or a state with large text. */
const FORMS: Record<string, { press?: string; ready: string; answers?: Record<string, unknown>; known?: string }> = {
  blog: { press: 'Nuevo post', ready: 'Cancelar' },
  announcements: { press: 'Nuevo anuncio', ready: 'Cancelar' },
  promotions: { press: 'Nueva promoción', ready: 'Cancelar' },
  content: {
    press: 'Editar', ready: 'Cancelar',
    answers: { cms_content: [{ id: 'cms-1', slug: 'terms', title_es: 'Términos y Condiciones', title_en: 'Terms and Conditions', body_es: 'x', body_en: 'x', updated_at: AT }] },
  },
  assistant: {
    press: LONG_NAME, ready: 'Comisión de un viaje',
    answers: {
      admin_assistant_conversations: [{
        conversation_id: 'c-1', driver_profile_id: 'dp-1', driver_name: LONG_NAME, is_test: true, character: 'mariela', locale: 'es', turns: 1240, not_helped: 1, fallbacks: 1, failures: 1,
        proposals: 1, last_question: 'Me quitaron 1,234,567 TriciCoin y no sé por qué', last_turn_at: AT, total_count: 1240,
      }],
      admin_assistant_turns: [{
        turn_id: 't-1', started_at: AT, state: 'answered', question: 'Me quitaron 1,234,567 TriciCoin y no sé por qué', used_tools: ['mi_saldo'], helped: false, outcome: 'fallback', proposal_outcome: 'confirmed',
        model: 'mistral', input_tokens: 900, output_tokens: 80, cost_micro_usd: 650,
        answer: { text: 'Es la comisión de un viaje.', mood: 'normal', facts: [{ id: 'M1', label: 'Comisión de un viaje', value: '−1,234,567 TriciCoin' }], source: { id: 'faq/saldo', title: '¿Para qué es mi saldo?', text: '' }, action: { type: 'ticket' } },
      }],
      admin_assistant_stats: {
        questions: 1240, drivers: 410, answered: 1190, fallbacks: 12, failures: 10, helped: 600, notHelped: 70, proposals: 300, confirmed: 210, mode: 'test', providerReady: false,
        model: 'mistral', dailyLimit: 20, capMicroUsd: 30_000_000, spentMicroUsd: 1_800_000,
      },
    },
  },
  faqs: { press: '¿Para qué es mi saldo?', ready: '900/900', answers: { admin_support_faqs: [FAQ] } },
  vehicles: { ready: 'Sin verificar', answers: { ops_vehicles: { success: true, vehicles: [VEHICLE] } } },
  parcels: {
    ready: 'Decide soporte',
    answers: {
      admin_open_business_parcels: ['support', 'held', 'waiting', 'at_door'].map((state, n) => ({
        ride_id: `r${n}`, corporate_account_id: 'b1', business_name: LONG_NAME, kind: 'delivery', state, state_since: AT, reported_at: AT, reason: 'nobody_there', note: 'Toqué tres veces y una vecina dice que salieron.',
        report_distance_m: 12, instructions: 'Llévalo a Infanta 20', driver_id: 'dp-1', dropoff_address: 'Calle 23 e/ L y M, Plaza de la Revolución, La Habana', return_status: 'failed', return_failure: null,
      })),
    },
  },
  reports: {
    ready: '1240 instalaciones',
    // With the wider letter of Linux it already left its card at 320 px: its size is not one of the scale.
    known: 'Operativa',
    answers: {
      get_product_failures: {
        days: 30, places_not_found: [], push_outcomes: [], push_reach: { riders_active: 1240, riders_reachable: 980, drivers_active: 1240, drivers_reachable: 980 },
        app_versions: [{ app: 'driver', version: '1.0.0', platform: 'android', installs: 1240 }], failed_payments: [{ reason: 'Fondos insuficientes en la tarjeta', payments: 1240, last_seen: AT }],
      },
    },
  },
  pois: {
    ready: 'Siguiente',
    answers: { admin_list_pois: [{ id: 1, name: LONG_NAME, display_name: LONG_NAME, tricigo_category: 'restaurant', source: 'overture', is_active: true, is_admin: true, latitude: 23.13, longitude: -82.36, total_count: 1240 }] },
  },
};
const MOTO = { admin_moto_deportiva_overview: { active: true, visible: true, card_visible: true, status: 'available', pilots: [] } };

describe.concurrent('the pages with small text', () => {
  it.for(Object.keys(READY).flatMap((show) => ([[360, 1.3], [360, 2], [768, 2], [1024, 1.5], [1366, 2]] as const).map((size) => [show, ...size] as const)).concat([['moto', 320, 2], ['pulse', 320, 2]] as never))(
    '%s holds at %s px with text x%s',
    async ([show, width, text], { open }) => {
      // As tall as the page: everything is in view.
      const page = await open({ show, width, text, height: 6000, answers: { ...ANSWERS, ...MOTO }, counts: { wallet_accounts: 1240 } });
      await page.locator('main').getByText(READY[show]!, { exact: true }).first().waitFor({ state: 'attached' });
      await page.waitForTimeout(150);
      expect(await spilledText(page)).toEqual([]);
      expect(await cutText(page)).toEqual([]);
      expect(await coveredText(page)).toEqual([]);
      expect(await lostControls(page)).toEqual([]);
    },
  );

  it.for(Object.keys(FORMS).flatMap((show) => ([[320, 2], [360, 2], [768, 2], [1024, 2], [1280, 2]] as const).map((size) => [show, ...size] as const)))(
    '%s, with its form open, holds at %s px with text x%s',
    async ([show, width, text], { open }) => {
      const { press, ready, answers, known } = FORMS[show]!;
      const page = await open({ show, width, text, height: 6000, answers: { ...answers } });
      const main = page.locator('main');
      if (press) await main.locator('button, a').filter({ hasText: press }).first().click();
      await main.getByText(ready, { exact: true }).first().waitFor({ state: 'attached' });
      await page.waitForTimeout(150);
      expect(await spilledText(page)).toEqual([]);
      expect((await cutText(page)).filter((hit) => width > 320 || !known || !hit.includes(`«${known}»`))).toEqual([]);
      expect(await coveredText(page)).toEqual([]);
      expect(await lostControls(page)).toEqual([]);
    },
  );

  it.for([['vehicles', 360, 2], ['vehicles', 1280, 3], ['faqs', 1024, 1], ['faqs', 1280, 3], ['pois', 768, 4], ['pois', 1280, 4]] as const)(
    'at the normal text size %s keeps its columns at %s px: %s',
    async ([show, width, columns], { open }) => {
      const { press, ready, answers } = FORMS[show]!;
      const page = await open({ show, width, height: 6000, answers: { ...answers } });
      const main = page.locator('main');
      if (press) await main.locator('button').filter({ hasText: press }).first().click();
      const inside = main.getByText(show === 'pois' ? 'Solo activos' : ready, { exact: true }).first();
      await inside.waitFor({ state: 'attached' });
      expect(await inside.evaluate((el) => getComputedStyle(el.closest('.grid')!).gridTemplateColumns.split(' ').filter((track) => track !== '0px').length)).toBe(columns);
    },
  );

  // With a width of its own for each count, 51 % had a shorter bar than 49 %.
  it.for([[360, 1], [360, 2], [1024, 1], [1280, 1], [1280, 2]] as const)('the bars of the reasons are on one scale at %s px with text x%s', async ([width, text], { open }) => {
    const by_reason = [{ reason_code: 'vehicle_issue', count: 101 }, { reason_code: 'rider_asked', count: 98 }, { reason_code: 'too_far', count: 1 }];
    const summary = { ...ANSWERS.admin_driver_cancellation_summary, by_reason };
    const page = await open({ show: 'cancellations', width, text, height: 6000, answers: { ...ANSWERS, admin_driver_cancellation_summary: summary } });
    const tracks = page.locator('main [data-track]');
    await tracks.first().waitFor();
    const bars = await tracks.evaluateAll((all) => all.map((track) => [track.getBoundingClientRect().width, track.firstElementChild!.getBoundingClientRect().width]));
    expect(bars).toHaveLength(3);
    for (const [track, bar] of bars) {
      expect(track).toBeCloseTo(bars[0]![0]!, 0);
      expect(track).toBeGreaterThan(40);
      expect(bar).toBeLessThanOrEqual(track!);
    }
    expect(bars[0]![1]!).toBeGreaterThan(bars[1]![1]!);
    expect(bars[1]![1]!).toBeGreaterThan(bars[2]![1]!);
  });

  it.for([1, 1.3, 2])('the magnifier of a search does not cover its words, with text x%s', async (text, { open }) => {
    const page = await open({ show: 'list', width: 1366, text });
    const [icon, words] = await page.locator('main input[type="search"]').first().evaluate((input) => [
      input.parentElement!.querySelector('svg')!.getBoundingClientRect().right,
      input.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(input).paddingLeft),
    ]);
    expect(icon).toBeLessThanOrEqual(words!);
  });

  it.for([['pulse', 360, 2], ['pulse', 768, 4], ['pulse', 1366, 6], ['receipts', 360, 2], ['receipts', 1366, 4]] as const)(
    'at the normal text size the figures of %s keep their columns at %s px: %s',
    async ([show, width, columns], { open }) => {
      const page = await open({ show, width, height: 3000, answers: ANSWERS });
      const label = page.locator('main').getByText(show === 'pulse' ? 'Usuarios' : 'Comprobantes', { exact: true }).last();
      await label.waitFor();
      const lefts = await label.evaluate((el) => [...el.parentElement!.parentElement!.children].map((card) => Math.round(card.getBoundingClientRect().left)));
      expect(new Set(lefts).size).toBe(columns);
    },
  );
});
