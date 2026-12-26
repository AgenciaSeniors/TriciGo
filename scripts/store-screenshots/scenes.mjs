// Each picture: where the person is, what the server knows and what they touch to get there.
import { PLACES, ago, ride } from './server.mjs';

const at = (place) => ({ latitude: PLACES[place].lat, longitude: PLACES[place].lng });
const see = (page, text, timeout = 20000) => page.getByText(text).first().waitFor({ timeout });
const touch = (page, text) => page.getByText(text).first().click();
const rest = (page, ms = 1500) => page.waitForTimeout(ms);
/** Every map of the screen, drawn to the end. */
async function maps(page) {
  await page.waitForFunction(() => window.captureMaps?.some((m) => !m.captureGone), null, { timeout: 15000 });
  await rest(page, 2500);
  await page.waitForFunction(() => window.captureMaps.filter((m) => !m.captureGone).every((m) => m.areTilesLoaded()), null, { timeout: 15000 }).catch(() => {});
  await rest(page, 700);
}
/** On a phone this line shrinks to fit (adjustsFontSizeToFit); a browser cuts it. */
const fit = (page, text) => page.getByText(text, { exact: true }).first().evaluate((node) => {
  let size = parseFloat(getComputedStyle(node).fontSize);
  while (node.scrollWidth > node.clientWidth && size > 12) node.style.setProperty('font-size', `${(size -= 0.5)}px`, 'important');
});

const ACTIVE = { status: 'driver_en_route', final_fare_cup: null, final_fare_trc: null, actual_distance_m: null, actual_duration_s: null, driver_arrived_at: null, pickup_at: null, completed_at: null, created_at: ago(4), accepted_at: ago(3), estimated_fare_cup: 2690, estimated_fare_trc: 2690 };

export const client = {
  // Someone who has not travelled yet: the services take the place of the last trip.
  home: { at: at('capitolio'), world: { tables: { rides: [] } }, go: async (page) => { await see(page, 'Manda paquetes puerta a puerta'); await rest(page); } },
  vehicles: {
    at: at('capitolio'),
    go: async (page) => {
      await see(page, 'Buscar dirección o lugar…');
      await touch(page, 'Buscar dirección o lugar…');
      await see(page, 'Lugares populares');
      await touch(page, 'Plaza de la Revolución');
      await see(page, /CUP/);
      await touch(page, 'Triciclo');
      await maps(page);
    },
  },
  trip: {
    at: at('capitolio'),
    world: {
      active: ride('capitolio', 'coppelia', ACTIVE),
      rpcs: { get_driver_position_v2: [{ latitude: 23.1377, longitude: -82.3641, heading: 118, speed: 6, recorded_at: ago(0), age_s: 2 }] },
    },
    go: async (page) => { await see(page, 'Carlos'); await maps(page); },
  },
  delivery: {
    at: at('capitolio'),
    world: {
      active: ride('almacenes', 'coppelia', { ...ACTIVE, status: 'in_progress', ride_mode: 'cargo', driver_arrived_at: ago(9), pickup_at: ago(7), created_at: ago(16), accepted_at: ago(15), share_token: 'a'.repeat(24) }),
      rpcs: {
        get_driver_position_v2: [{ latitude: 23.137542, longitude: -82.369014, heading: 268, speed: 6, recorded_at: ago(0), age_s: 2 }],
        get_delivery_details_for_ride: [{ package_description: 'Caja con un regalo', package_category: 'paquete_pequeno', estimated_weight_kg: 3, recipient_name: 'Ana', recipient_phone: null, client_accompanies: false, delivery_otp: '4826', pickup_photo_url: null, delivery_photo_url: null, special_instructions: null }],
      },
    },
    go: async (page) => {
      await see(page, /paquete/i);
      await maps(page);
      // The map stays; below it, the parcel and the code for whoever receives it.
      await page.getByText('Compartir enlace y código').first().evaluate((node) => {
        let box = node.parentElement;
        while (box && box.scrollHeight <= box.clientHeight + 40) box = box.parentElement;
        const text = (what) => [...box.querySelectorAll('*')].find((e) => e.childElementCount === 0 && e.textContent === what);
        box.scrollTop += text('Comparte con el destinatario').getBoundingClientRect().top - [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && e.textContent === 'Seguridad').getBoundingClientRect().bottom - 78;
      });
      await rest(page, 800);
    },
  },
  wallet: { at: at('capitolio'), path: '/wallet', go: async (page) => { await see(page, '12,500 TriciCoin'); await rest(page, 2500); await fit(page, '12,500 TriciCoin'); } },
  rides: { at: at('capitolio'), path: '/rides', go: async (page) => { await see(page, /Coppelia/); await rest(page, 2000); } },
};

const OFFER = ride('central', 'fabrica', { ...ACTIVE, status: 'searching', driver_id: null, vehicle_id: null, accepted_at: null, created_at: ago(0), estimated_fare_cup: 5170, estimated_fare_trc: 5170, estimated_distance_m: 7830, estimated_duration_s: 1740 });
export const driver = {
  home: { at: at('capitolio'), go: async (page) => { await maps(page); await rest(page, 1500); } },
  offer: {
    at: at('capitolio'),
    world: { tables: { ride_offers: [{ expires_at: new Date(Date.parse(ago(0)) + 48000).toISOString(), offered_at: ago(0), status: 'pending', rides: OFFER }] } },
    go: async (page) => { await rest(page, 9000); },
  },
  trip: {
    at: { latitude: 23.137585, longitude: -82.367653 }, // on Neptuno, on the way
    world: { active: ride('capitolio', 'coppelia', { ...ACTIVE, status: 'in_progress', driver_arrived_at: ago(6), pickup_at: ago(4), created_at: ago(14), accepted_at: ago(13) }) },
    go: async (page) => {
      await see(page, 'Dirígete por Neptuno');
      // It drives on until the map has turned to where it goes.
      const turned = () => page.evaluate(() => window.captureMaps.some((m) => !m.captureGone && Math.abs(m.getBearing()) > 88));
      for (let step = 1; step <= 10 && !(step > 3 && await turned()); step += 1) {
        await page.evaluate((coords) => window.captureGoTo(coords), { latitude: 23.13756, longitude: -82.367653 - step * 0.0002, heading: 268, speed: 6 });
        await rest(page, 1500);
      }
      if (!await turned()) throw new Error('the map did not turn');
      await maps(page);
    },
  },
  earnings: { at: at('capitolio'), path: '/earnings', go: async (page) => { await rest(page, 6000); } },
  wallet: { at: at('capitolio'), path: '/wallet', go: async (page) => { await rest(page, 6000); } },
  trips: { at: at('capitolio'), path: '/trips', go: async (page) => { await rest(page, 6000); } },
  // No telephone: any Cuban number may be somebody's.
  profile: { at: at('capitolio'), path: '/profile', world: { phone: null }, go: async (page) => { await rest(page, 6000); } },
};
