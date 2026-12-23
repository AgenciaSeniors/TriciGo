// Where each kind of vehicle cannot go in Havana. Public roads only: a restricted area is never
// written here, in an app or in a drawing (TG-89).
//
// `lines` are the stretches of road, as [lat, lng], from OpenStreetMap (ODbL) via Overture Maps
// 2026-12-16.0. For a tunnel they are only the part under the water, where no other street runs:
// the streets above its ramps never match.
// `state`: 'proposed' until someone in Havana confirms the sign on the road.

export const RULES = [
  {
    id: 'bay-tunnel',
    name: 'Túnel de la bahía',
    state: 'confirmed', // by the ticket (TG-89); the sign for large motorbikes is still to be photographed
    denied: ['moto', 'triciclo', 'bicicleta'],
    why: 'Motos, triciclos y bicicletas no pasan por el túnel.',
    source: [
      'OSM ways of the tunnel: motorcycle=no, bicycle=no, minspeed=60',
      'Ley 109, artículo 123: a vehicle that cannot keep 60 km/h does not enter a tunnel',
    ],
    toleranceM: 60,
    minRunM: 150,
    lines: [
      { toward: 'Habana Vieja', points: [[23.149021, -82.355505], [23.146484, -82.356744]] },
      { toward: 'Habana del Este', points: [[23.146448, -82.356685], [23.149086, -82.35539]] },
    ],
    // A silent waypoint at the head of the bay takes any router round it, even one that cannot
    // exclude a road. Placed further along, some routes come back through the tunnel.
    round: { 'Habana del Este': [23.12, -82.32352], 'Habana Vieja': [23.11945, -82.32385] },
  },
  {
    id: 'linea-tunnel',
    name: 'Túnel de Línea',
    state: 'proposed',
    denied: ['triciclo', 'bicicleta'],
    why: 'Túnel con velocidad mínima de 60 km/h.',
    source: ['OSM: bicycle=no, minspeed=60, nothing about motorbikes', 'Ley 109, artículo 123'],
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
    state: 'proposed',
    denied: ['moto', 'triciclo', 'bicicleta'],
    why: 'Túnel con velocidad mínima de 60 km/h; el mapa abierto también excluye a las motos.',
    source: ['OSM: motorcycle=no, bicycle=no, minspeed=60', 'Ley 109, artículo 123'],
    toleranceM: 40,
    minRunM: 50,
    lines: [
      { toward: 'Miramar', points: [[23.130234, -82.410661], [23.129661, -82.411412]] },
      { toward: 'Vedado', points: [[23.12961, -82.411379], [23.13018, -82.410629]] },
    ],
  },
];

// A line down the channel and the bay to its head. A trip between its two sides that cannot use the
// tunnel passes south of the last point, so it is at least as long as going there and on.
export const BAY = {
  cut: [[23.4, -82.357], [23.15, -82.357], [23.144, -82.352], [23.139, -82.346], [23.133, -82.343], [23.124, -82.342], [23.1185, -82.3425]],
  head: [23.1185, -82.3425],
};
