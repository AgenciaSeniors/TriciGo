import type { RouteVehicle } from './vehicleRoutes';

/**
 * Where each kind of vehicle cannot go (TG-89): the one list the quote, the rider's map and the
 * driver's navigation read.
 *
 * - `state: 'confirmed'` has a source that settles it and changes routes. `'to_confirm'` is written
 *   down so someone in the city can check the sign on the road; until then it changes nothing.
 * - Public roads only. A military or private area is never written here: this file ships inside the
 *   apps. Those need a list the server keeps to itself.
 * - `version` is the day the entry was last checked. Change it with the entry.
 * - Positions are [lat, lng], from OpenStreetMap (ODbL) through Overture Maps 2026-12-16.0.
 *
 * How each one was measured: the TG-89 plan of 2026-12-23, in AgenciaSeniors/TriciGo#2040.
 */
export interface VehicleRouteRule {
  id: string;
  /** Proper name, shown as it is in every language. */
  name: string;
  version: string;
  state: 'confirmed' | 'to_confirm';
  denied: RouteVehicle[];
  source: string[];
  /** Stretches of road. For a tunnel, only the part under the water: no other street runs there. */
  lines?: {
    /** The side this direction goes to. */
    toward: string;
    points: [number, number][];
    /** Where a vehicle that cannot use it is sent instead, in this direction. */
    around?: [number, number];
  }[];
  /** How far from the line a route still counts as on it. */
  toleranceM?: number;
  /** A shorter run beside the line is a crossing, not the stretch. */
  minRunM?: number;
  /** A closed area instead of a stretch. */
  area?: [number, number][];
}

export const VEHICLE_ROUTE_RULES: VehicleRouteRule[] = [
  {
    id: 'bay-tunnel',
    name: 'Túnel de la bahía',
    version: '2026-12-23',
    state: 'confirmed',
    denied: ['moto', 'triciclo', 'bicicleta'],
    source: [
      'OpenStreetMap, both tubes: motorcycle=no, bicycle=no, minspeed=60',
      'Ley 109, artículo 123: no entra a un túnel el vehículo que no pueda ir a 60 km/h',
    ],
    toleranceM: 60,
    minRunM: 150,
    // `around` is the head of the bay. Two kilometres further on, 15 % of the routes came back
    // through the tunnel; there, none of 1,500 did.
    lines: [
      { toward: 'Habana Vieja', points: [[23.149021, -82.355505], [23.146484, -82.356744]], around: [23.11945, -82.32385] },
      { toward: 'Habana del Este', points: [[23.146448, -82.356685], [23.149086, -82.35539]], around: [23.12, -82.32352] },
    ],
  },
  {
    id: 'linea-tunnel',
    name: 'Túnel de Línea',
    version: '2026-12-23',
    state: 'to_confirm',
    denied: ['triciclo', 'bicicleta'],
    source: ['OpenStreetMap: bicycle=no, minspeed=60, nothing about motorbikes', 'Ley 109, artículo 123'],
    toleranceM: 40,
    minRunM: 50,
    lines: [
      { toward: 'Miramar', points: [[23.128798, -82.410644], [23.128251, -82.411324]] },
      { toward: 'Vedado', points: [[23.12814, -82.411345], [23.128705, -82.41064]] },
    ],
  },
  {
    id: 'quinta-tunnel',
    name: 'Túnel de Quinta Avenida',
    version: '2026-12-23',
    state: 'to_confirm',
    denied: ['moto', 'triciclo', 'bicicleta'],
    source: ['OpenStreetMap: motorcycle=no, bicycle=no, minspeed=60', 'Ley 109, artículo 123'],
    toleranceM: 40,
    minRunM: 50,
    lines: [
      { toward: 'Miramar', points: [[23.130234, -82.410661], [23.129661, -82.411412]] },
      { toward: 'Vedado', points: [[23.12961, -82.411379], [23.13018, -82.410629]] },
    ],
  },
  {
    id: 'malecon',
    name: 'Malecón',
    version: '2026-12-23',
    state: 'to_confirm',
    denied: ['bicicleta'],
    source: ['OpenStreetMap: bicycle=no; nothing about motorbikes or tricycles'],
    toleranceM: 40,
    minRunM: 150,
    lines: [{
      toward: 'Habana Vieja',
      points: [
        [23.14034, -82.40399], [23.14434, -82.39757], [23.14468, -82.39588], [23.1454, -82.39495], [23.1459, -82.39379],
        [23.14656, -82.39009], [23.1461, -82.38637], [23.14523, -82.38409], [23.14491, -82.38366], [23.14445, -82.37978],
        [23.14252, -82.37593], [23.14152, -82.37319], [23.14162, -82.36889], [23.14214, -82.36459], [23.14246, -82.3635],
        [23.14359, -82.36145], [23.1457, -82.3587],
      ],
    }],
  },
];

/**
 * Down the channel and the bay to its head. A trip with an end on each side goes through the tunnel
 * or south of the last point: there is no other way.
 */
export const BAY_CUT: [number, number][] = [
  [23.4, -82.357], [23.15, -82.357], [23.144, -82.352], [23.139, -82.346], [23.133, -82.343], [23.124, -82.342], [23.1185, -82.3425],
];

/** Where the way round leaves for El Morro, La Cabaña and Casablanca: the junction of the Vía Monumental. */
export const BAY_JUNCTION: [number, number] = [23.14, -82.3];
