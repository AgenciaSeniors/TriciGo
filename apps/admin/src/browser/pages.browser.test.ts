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
const MOTO = { admin_moto_deportiva_overview: { active: true, visible: true, card_visible: true, status: 'available', pilots: [] } };

describe.concurrent('the pages with small text', () => {
  it.for(Object.keys(READY).flatMap((show) => ([[360, 1.3], [360, 2], [768, 2], [1024, 1.5], [1366, 2]] as const).map((size) => [show, ...size] as const)).concat([['moto', 320, 2]] as never))(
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
