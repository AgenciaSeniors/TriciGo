import { describe, expect, it } from 'vitest';
import { ALL_PRESETS, haversineDistance } from '../geo';

// The popular places are written by hand, and twelve of them were wrong: "Hotel
// Nacional" was 1.7 km from the hotel, and "Malecón y Crespo" was in the sea (TG-460).
//
// Checked on 2026-12-23. `place` is where the place is, in two sources: our own places
// (`cuba_pois`, by id) and OpenStreetMap (n = node, w = way, r = relation). `stop` is the
// point of the street next to it that a car reaches, on the OpenStreetMap roads for cars
// (OSRM `nearest`, 0 or 1 m from the street named). To move a place, check it again in both
// sources and change it here too.

/** The farthest a popular place can be from the point that was checked. */
const MAX_M = 60;

interface CheckedPlace {
  label: string;
  place: [number, number];
  sources: string;
  stop: [number, number];
  street: string;
  /** Metres from the place to where a car stops, when they are more than MAX_M, and why. */
  walk?: [number, string];
}

const CHECKED: CheckedPlace[] = [
  { label: 'Hotel Nacional', place: [23.1435, -82.38075], sources: 'cuba_pois 195601, OSM w1497720993', stop: [23.14338, -82.38085], street: 'Calle O' },
  { label: 'Capitolio', place: [23.13527, -82.35971], sources: 'OSM r12639209, cuba_pois 196743 (16 m away)', stop: [23.13525, -82.35878], street: 'Paseo del Prado', walk: [95, 'the steps are on Prado, and the building is 90 m deep'] },
  { label: 'Plaza de la Catedral', place: [23.14087, -82.35165], sources: 'cuba_pois 197498, OSM w36978157', stop: [23.1409, -82.3523], street: 'Empedrado', walk: [67, 'the square is for people on foot'] },
  { label: 'Miramar Trade Center', place: [23.10854, -82.44131], sources: 'OSM n6058719193, cuba_pois 71122 (21 m away)', stop: [23.10874, -82.44152], street: '3ra Avenida' },
  { label: 'Universidad de La Habana', place: [23.13687, -82.38148], sources: 'cuba_pois 195533, OSM w369948122 (72 m away, the middle of the campus)', stop: [23.13734, -82.38105], street: 'San Lázaro', walk: [68, 'the steps of the Escalinata'] },
  { label: 'Malecón', place: [23.14359, -82.36145], sources: 'street_intersections Crespo × Malecón, OSM w23905457 (Crespo)', stop: [23.14359, -82.36145], street: 'Malecón' },
  { label: 'Parque Central', place: [23.1375, -82.35873], sources: 'cuba_pois 11241, OSM w23872622', stop: [23.13745, -82.35905], street: 'Paseo del Prado' },
  { label: 'Plaza de la Revolución', place: [23.12289, -82.38665], sources: 'OSM n4902442624 (Memorial José Martí)', stop: [23.12378, -82.38631], street: 'Paseo', walk: [105, 'cars go along Paseo, in front of the memorial'] },
  { label: 'Parque Céspedes', place: [20.02149, -75.82949], sources: 'OSM w39075070, cuba_pois 17380 (14 m away)', stop: [20.02121, -75.82944], street: 'Heredia' },
  { label: 'Hotel Casa Granda', place: [20.02128, -75.82924], sources: 'cuba_pois 207794, OSM n2254451808 (its roof garden, Heredia 201)', stop: [20.02128, -75.8292], street: 'San Pedro' },
  { label: 'Plaza del Carmen', place: [21.37997, -77.92336], sources: 'OSM w139539203, cuba_pois 206004 (22 m away)', stop: [21.3799, -77.92356], street: 'Carmen' },
  { label: 'Plaza de la Marqueta', place: [20.88538, -76.26001], sources: 'OSM w1435570037, cuba_pois 206615', stop: [20.88548, -76.25965], street: 'Mártires' },
  { label: 'Plaza Mayor', place: [21.80519, -79.98448], sources: 'OSM w1483910915, cuba_pois 17387', stop: [21.80552, -79.9858], street: 'Boca', walk: [142, 'the streets around the square are for people on foot'] },
  { label: 'Hotel Meliá Internacional', place: [23.1591, -81.24048], sources: 'OSM w428366754, cuba_pois 201147 (81 m away, on its front)', stop: [23.15843, -81.23996], street: 'Avenida Las Américas', walk: [92, 'the gardens and the drive of the hotel'] },
  { label: 'Parque Martí', place: [22.14596, -80.45308], sources: 'OSM w54638720, cuba_pois 17411', stop: [22.14561, -80.45311], street: 'Avenida 54' },
  { label: 'Monumento Che Guevara', place: [22.40266, -79.97934], sources: 'OSM w46494099, cuba_pois 10438', stop: [22.40226, -79.97945], street: 'Avenida de los Desfiles' },
  { label: 'Centro Histórico', place: [22.41635, -83.69825], sources: 'street_intersections Rafael Morales (San Juan) × Martí, OSM road "Martí"', stop: [22.41635, -83.69825], street: 'Calle Martí' },
  { label: 'Parque de la Libertad', place: [23.04705, -81.57833], sources: 'OSM w135471601, cuba_pois: its hotels El Louvre and Velasco', stop: [23.04666, -81.57834], street: 'Milanés' },
];

const at = ([latitude, longitude]: [number, number]) => ({ latitude, longitude });

describe('the popular places are where they say (TG-460)', () => {
  it('every one of them was checked, and nothing else is on the list', () => {
    expect(ALL_PRESETS.map((p) => p.label).sort()).toEqual(CHECKED.map((c) => c.label).sort());
  });

  it.each(CHECKED)('$label: at the street next to the place, and named by it', ({ label, place, stop, street, walk }) => {
    const preset = ALL_PRESETS.find((p) => p.label === label)!;
    expect(Math.round(haversineDistance(preset, at(stop)))).toBeLessThanOrEqual(MAX_M);
    expect(Math.round(haversineDistance(preset, at(place)))).toBeLessThanOrEqual(walk?.[0] ?? MAX_M);
    expect(preset.address).toContain(street);
  });
});
