// Origin->destination landing pages for the José Martí airport (Havana) routes.
// High transactional intent ("taxi del aeropuerto de La Habana al Vedado") +
// the tourist-overcharge pain point. Honest framing: approximate distances,
// a route description and a way to check an estimate, not a quoted fare.

export interface RouteFaq {
  q: string;
  a: string;
}

export interface AirportRoute {
  /** URL slug: /transporte/aeropuerto-la-habana/<slug> */
  slug: string;
  /** Destination display name. */
  destino: string;
  /** Short approximate-distance note (factual, kept vague on purpose). */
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

export const AIRPORT_ROUTES: AirportRoute[] = [
  {
    slug: 'vedado',
    destino: 'El Vedado',
    distancia: 'unos 16-18 km (aprox. 25-40 minutos según el tránsito)',
    metaDescription:
      'Del aeropuerto José Martí a El Vedado en taxi. Consulta la distancia aproximada y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'Si vas a El Vedado desde el Aeropuerto Internacional José Martí, ten a mano la dirección de tu hotel o casa particular. La Rampa y el malecón son referencias útiles para ubicarte.',
    bodyParagraphs: [
      'El aeropuerto está al sur de La Habana, en Boyeros, y El Vedado queda hacia el norte, junto al malecón. Son <strong>unos 16-18 km</strong> que, según el tránsito y la hora, se recorren en aproximadamente 25 a 40 minutos.',
      'Indica tu terminal y marca la entrada del alojamiento en el mapa. Revisa el <strong>estimado en CUP</strong> para ese recorrido antes de confirmar.',
      'Si viajas con maletas hacia El Vedado, un auto te deja espacio para el equipaje. Con <strong>TriciGo</strong> puedes seguir el recorrido en el mapa y pagar en efectivo o con créditos TriciCoin.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto de La Habana a El Vedado?',
        a: 'Aproximadamente 25 a 40 minutos según el tránsito y la hora del día. La distancia ronda los 16-18 km entre Boyeros (donde está el aeropuerto) y El Vedado.',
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
    distancia: 'unos 18-20 km (aprox. 30-45 minutos según el tránsito)',
    metaDescription:
      'Del aeropuerto José Martí a La Habana Vieja en taxi. Consulta la distancia aproximada y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'El Centro Histórico de La Habana Vieja —la Catedral, la Plaza Vieja, el Capitolio— es el corazón turístico de la ciudad y uno de los traslados más comunes desde el Aeropuerto José Martí. Esto es lo que conviene saber del viaje.',
    bodyParagraphs: [
      'Del aeropuerto, al sur en Boyeros, hasta el casco histórico junto a la bahía hay <strong>unos 18-20 km</strong>, que se recorren en aproximadamente 30 a 45 minutos según el tránsito.',
      'Si el alojamiento está en una calle peatonal, pregunta antes cuál es la esquina más cercana a la que puede llegar el auto. Usa esa esquina como destino.',
      'En <strong>TriciGo</strong>, marca el punto exacto de destino en La Habana Vieja y revisa el estimado antes de pedir el auto. Cuando un conductor acepte, podrás seguir su llegada en el mapa.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto a La Habana Vieja?',
        a: 'Alrededor de 30 a 45 minutos según el tránsito, para unos 18-20 km entre el aeropuerto (Boyeros) y el centro histórico junto a la bahía.',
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
    distancia: 'unos 20-22 km (aprox. 30-45 minutos según el tránsito)',
    metaDescription:
      'Del aeropuerto José Martí a Miramar (Playa). Consulta la distancia aproximada y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'Miramar, en el municipio Playa, concentra embajadas, oficinas y hoteles en el oeste de La Habana. Para ubicar tu destino, busca la dirección completa y la calle que cruza.',
    bodyParagraphs: [
      'Desde el aeropuerto, al sur de la ciudad, hasta Miramar hay <strong>unos 20-22 km</strong>, aproximadamente 30 a 45 minutos según el tránsito.',
      'Si vas a una oficina o embajada con varias entradas, confirma cuál recibe visitantes. Marca ese punto en el mapa para consultar el recorrido hasta la entrada correcta.',
      'Con <strong>TriciGo</strong> pides un auto a Miramar y <strong>ves el estimado en CUP antes de confirmar</strong>. Conductor verificado, seguimiento en tiempo real, pago en efectivo o con TriciCoin, sin tarjeta extranjera.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto a Miramar?',
        a: 'Aproximadamente 30 a 45 minutos según el tránsito, para unos 20-22 km entre el aeropuerto (Boyeros) y Miramar (Playa), al oeste de la ciudad.',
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
    distancia: 'unos 30-35 km (aprox. 45-60 minutos según el tránsito)',
    metaDescription:
      'Del aeropuerto José Martí a Playas del Este. Consulta la distancia aproximada hasta la costa y cómo ver el estimado en CUP antes de pedir el viaje.',
    intro:
      'Las Playas del Este —Santa María del Mar, Guanabo, Boca Ciega— son el destino de sol y arena más cercano a La Habana. Si llegas al Aeropuerto José Martí y vas directo a la playa, este es el traslado más largo dentro del área de la capital.',
    bodyParagraphs: [
      'Del aeropuerto, al sur de la ciudad, hasta las Playas del Este, al noreste, hay <strong>unos 30-35 km</strong>, aproximadamente 45 a 60 minutos según el tránsito.',
      'Comprueba qué playa queda junto a tu alojamiento. Si vas a Guanabo, elige tu dirección allí en vez de marcar una entrada a Santa María del Mar.',
      'Con <strong>TriciGo</strong> pides un auto hasta Santa María, Guanabo o Boca Ciega y <strong>ves el estimado en CUP antes de confirmar</strong>. Conductor verificado, seguimiento en vivo y pago en efectivo o con TriciCoin.',
    ],
    faqs: [
      {
        q: '¿Cuánto se tarda del aeropuerto a las Playas del Este?',
        a: 'Aproximadamente 45 a 60 minutos según el tránsito, para unos 30-35 km entre el aeropuerto (Boyeros) y las Playas del Este (Santa María, Guanabo).',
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
