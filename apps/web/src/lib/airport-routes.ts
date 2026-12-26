// Origin->destination landing pages for the José Martí airport (Havana) routes.
// High transactional intent ("taxi del aeropuerto de La Habana al Vedado") +
// the tourist-overcharge pain point. Honest framing: distances measured on the
// road to one named place, a price for that trip, and a way to check the estimate
// of the real one. Never a quoted fare.

export interface RouteFaq {
  q: string;
  a: string;
}

/**
 * A trip from Terminal 3, measured on the roads for cars of OpenStreetMap (OSRM) on
 * 2026-12-23, without traffic. It starts at the street of the terminal (22.99803,
 * -82.40797, AIRPORT_PICKUP) and ends at `stop`, where a car stops next to the place. To change a
 * place, measure it again: the texts below are checked against these numbers.
 */
export interface AirportTrip {
  /** With its article: "el Hotel Habana Libre". */
  place: string;
  stop: readonly [latitude: number, longitude: number];
  metres: number;
  seconds: number;
}

/** Where every AirportTrip starts. */
export const AIRPORT_PICKUP: readonly [latitude: number, longitude: number] = [22.99803, -82.40797];

export interface AirportRoute {
  /** URL slug: /transporte/aeropuerto-la-habana/<slug> */
  slug: string;
  /** Destination display name. */
  destino: string;
  /** The trip whose distance, time and price the page gives. */
  trip: AirportTrip;
  /** Others that the texts name. */
  otherTrips?: AirportTrip[];
  /** The line under the title, from `trip`. */
  distancia: string;
  metaDescription: string;
  intro: string;
  bodyParagraphs: string[];
  faqs: RouteFaq[];
}

export const AIRPORT = {
  name: 'Aeropuerto Internacional José Martí',
  shortName: 'aeropuerto de La Habana',
  bookingNote:
    'Antes de confirmar verás un estimado en CUP. La recogida depende de que un conductor acepte tu pedido. Al terminar la espera sin costo, se cobra cada minuto completo adicional hasta un máximo por viaje.',
  hubPath: '/transporte/aeropuerto-la-habana',
};

const HABANA_LIBRE: AirportTrip = { place: 'el Hotel Habana Libre', stop: [23.13934, -82.38276], metres: 18_215, seconds: 1_416 };
const CAPITOLIO: AirportTrip = { place: 'el Capitolio', stop: [23.13525, -82.35879], metres: 19_853, seconds: 1_570 };
const CATEDRAL: AirportTrip = { place: 'la Plaza de la Catedral', stop: [23.1409, -82.3523], metres: 20_969, seconds: 1_676 };
const TRADE_CENTER: AirportTrip = { place: 'el Miramar Trade Center', stop: [23.10874, -82.44152], metres: 16_534, seconds: 1_265 };
const SANTA_MARIA: AirportTrip = { place: 'el Hotel Tropicoco, en Santa María del Mar', stop: [23.17515, -82.18928], metres: 42_669, seconds: 2_492 };
const GUANABO: AirportTrip = { place: 'Guanabo', stop: [23.16959, -82.12585], metres: 48_536, seconds: 2_724 };

const distanceLine = ({ place, metres, seconds }: AirportTrip): string =>
  `Unos ${Math.round(metres / 1000)} km hasta ${place} (${Math.round(seconds / 60)} minutos sin tránsito)`;

export const AIRPORT_ROUTES: AirportRoute[] = [
  {
    slug: 'vedado',
    destino: 'El Vedado',
    trip: HABANA_LIBRE,
    distancia: distanceLine(HABANA_LIBRE),
    metaDescription:
      'Del aeropuerto José Martí a El Vedado en taxi. Consulta la distancia aproximada y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'Si vas a El Vedado desde el Aeropuerto Internacional José Martí, ten a mano la dirección de tu hotel o casa particular. La Rampa y el malecón son referencias útiles para ubicarte.',
    bodyParagraphs: [
      'El aeropuerto está al sur de La Habana, en Boyeros, y El Vedado queda hacia el norte, junto al malecón. Desde la Terminal 3 hasta el Hotel Habana Libre son <strong>unos 18 km</strong> y unos 24 minutos sin tránsito. En las horas de más tránsito se tarda más.',
      'Indica tu terminal y marca la entrada del alojamiento en el mapa. Revisa el <strong>estimado en CUP</strong> para ese recorrido antes de confirmar.',
      'Si viajas con maletas hacia El Vedado, un auto te deja espacio para el equipaje. Con <strong>TriciGo</strong> puedes seguir el recorrido en el mapa y pagar en efectivo o con créditos TriciCoin.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto de La Habana a El Vedado?',
        a: 'Sin tránsito, unos 24 minutos desde la Terminal 3 hasta el Hotel Habana Libre, que está a unos 18 km. En las horas de más tránsito se tarda más.',
      },
      {
        q: '¿Cuánto cuesta el taxi del aeropuerto a El Vedado?',
        a: 'El estimado cambia con la distancia, la hora y el vehículo. Para consultar el de tu viaje, elige tu punto de recogida y la dirección de El Vedado en TriciGo.',
      },
      {
        q: '¿Puedo pagar en pesos cubanos?',
        a: 'Sí. Con TriciGo pagas en CUP, en efectivo o con créditos TriciCoin. No necesitas tarjeta extranjera ni pagar en divisa.',
      },
    ],
  },
  {
    slug: 'habana-vieja',
    destino: 'La Habana Vieja',
    trip: CAPITOLIO,
    otherTrips: [CATEDRAL],
    distancia: distanceLine(CAPITOLIO),
    metaDescription:
      'Del aeropuerto José Martí a La Habana Vieja en taxi. Consulta la distancia aproximada y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'El Centro Histórico de La Habana Vieja —la Catedral, la Plaza Vieja, el Capitolio— es el corazón turístico de la ciudad y uno de los traslados más comunes desde el Aeropuerto José Martí. Esto es lo que conviene saber del viaje.',
    bodyParagraphs: [
      'Del aeropuerto, al sur en Boyeros, hasta el Capitolio hay <strong>unos 20 km</strong>, unos 26 minutos sin tránsito. Hasta la Plaza de la Catedral, junto a la bahía, son unos 21 km y unos 28 minutos. En las horas de más tránsito se tarda más.',
      'Si el alojamiento está en una calle peatonal, pregunta antes cuál es la esquina más cercana a la que puede llegar el auto. Usa esa esquina como destino.',
      'En <strong>TriciGo</strong>, marca el punto exacto de destino en La Habana Vieja y revisa el estimado antes de pedir el auto. Cuando un conductor acepte, podrás seguir su llegada en el mapa.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto a La Habana Vieja?',
        a: 'Sin tránsito, unos 26 minutos hasta el Capitolio, a unos 20 km de la Terminal 3. En las horas de más tránsito se tarda más.',
      },
      {
        q: '¿Es seguro tomar un taxi en el aeropuerto de noche?',
        a: 'Con TriciGo el conductor está verificado, sigues el viaje en tiempo real y cuentas con botón SOS. Además ves el estimado en CUP antes de confirmar.',
      },
      {
        q: '¿Conviene auto o algo más económico con maletas?',
        a: 'Con equipaje, el auto es lo más cómodo y práctico desde el aeropuerto. El triciclo y la moto van mejor para trayectos cortos sin maletas dentro de la ciudad.',
      },
    ],
  },
  {
    slug: 'miramar',
    destino: 'Miramar (Playa)',
    trip: TRADE_CENTER,
    distancia: distanceLine(TRADE_CENTER),
    metaDescription:
      'Del aeropuerto José Martí a Miramar (Playa). Consulta la distancia aproximada y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'Miramar, en el municipio Playa, concentra embajadas, oficinas y hoteles en el oeste de La Habana. Para ubicar tu destino, busca la dirección completa y la calle que cruza.',
    bodyParagraphs: [
      'Desde la Terminal 3, al sur de la ciudad, hasta el Miramar Trade Center hay <strong>unos 17 km</strong>, unos 21 minutos sin tránsito. En las horas de más tránsito se tarda más.',
      'Si vas a una oficina o embajada con varias entradas, confirma cuál recibe visitantes. Marca ese punto en el mapa para consultar el recorrido hasta la entrada correcta.',
      'Con <strong>TriciGo</strong> pides un auto a Miramar y <strong>ves el estimado en CUP antes de confirmar</strong>. Conductor verificado, seguimiento en tiempo real, pago en efectivo o con TriciCoin, sin tarjeta extranjera.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto a Miramar?',
        a: 'Sin tránsito, unos 21 minutos desde la Terminal 3 hasta el Miramar Trade Center, que está a unos 17 km. En las horas de más tránsito se tarda más.',
      },
      {
        q: '¿Cuánto cuesta el viaje del aeropuerto a Miramar?',
        a: 'La distancia, la hora y el vehículo influyen en el estimado. Al elegir la terminal y tu destino en Miramar, puedes revisar el importe en CUP antes de confirmar.',
      },
      {
        q: '¿Puedo pedir el viaje al aterrizar?',
        a: 'Sí. Lo pides desde la app y ves el estimado en CUP antes de confirmar, así no tienes que negociar con maletas en mano.',
      },
    ],
  },
  {
    slug: 'playas-del-este',
    destino: 'Playas del Este',
    trip: SANTA_MARIA,
    otherTrips: [GUANABO],
    distancia: distanceLine(SANTA_MARIA),
    metaDescription:
      'Del aeropuerto José Martí a Playas del Este. Consulta la distancia aproximada hasta la costa y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'Las Playas del Este —Santa María del Mar, Guanabo, Boca Ciega— son el destino de sol y arena más cercano a La Habana. Si llegas al Aeropuerto José Martí y vas directo a la playa, este es el traslado más largo dentro del área de la capital.',
    bodyParagraphs: [
      'De la Terminal 3, al sur de la ciudad, hasta el Hotel Tropicoco, en Santa María del Mar, hay <strong>unos 43 km</strong>, unos 42 minutos sin tránsito. Hasta Guanabo son unos 49 km y unos 45 minutos. En las horas de más tránsito se tarda más.',
      'Comprueba qué playa queda junto a tu alojamiento. Si vas a Guanabo, elige tu dirección allí en vez de marcar una entrada a Santa María del Mar.',
      'Con <strong>TriciGo</strong> pides un auto hasta Santa María, Guanabo o Boca Ciega y <strong>ves el estimado en CUP antes de confirmar</strong>. Conductor verificado, seguimiento en vivo y pago en efectivo o con TriciCoin.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto a las Playas del Este?',
        a: 'Sin tránsito, unos 42 minutos hasta Santa María del Mar, a unos 43 km de la Terminal 3, y unos 45 minutos hasta Guanabo, a unos 49 km. En las horas de más tránsito se tarda más.',
      },
      {
        q: '¿Cuánto cuesta el taxi del aeropuerto a Santa María o Guanabo?',
        a: 'El recorrido cambia según la playa y la dirección que elijas. Marca el destino exacto y revisa el estimado en CUP para la hora y el vehículo de tu viaje antes de confirmar.',
      },
      {
        q: '¿Vale la pena pedir el viaje por app para ir a la playa?',
        a: 'Sí, sobre todo en un trayecto largo: puedes revisar el estimado antes de pedir el viaje y elegir dónde encontrarte con el conductor. Pagas en CUP, sin tarjeta extranjera.',
      },
    ],
  },
];

export function getAllRouteSlugs(): string[] {
  return AIRPORT_ROUTES.map((r) => r.slug);
}

export function getRouteBySlug(slug: string): AirportRoute | null {
  return AIRPORT_ROUTES.find((r) => r.slug === slug) ?? null;
}
