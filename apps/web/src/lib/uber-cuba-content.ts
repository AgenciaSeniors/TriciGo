// Availability checked on 2027-01-02 against https://www.uber.com/gb/en/r/cities/.
// Recheck the directory before changing the date. Avoid guesses about legal causes.
export interface UberCubaContent {
  metaTitle: string;
  metaDescription: string;
  h1: string;
  intro: string;
  bodyParagraphs: string[];
  faqs: { q: string; a: string }[];
}

export const UBER_CUBA: UberCubaContent = {
  metaTitle: '¿Hay Uber en Cuba? Cómo pedir un viaje en La Habana',
  metaDescription: 'Consulta si hay Uber en Cuba y cómo pedir un viaje en La Habana con TriciGo. Revisa el precio estimado en CUP antes de confirmar y elige cómo pagar.',
  h1: '¿Hay Uber en Cuba?',
  intro: 'Cuba no figura en el directorio de ciudades de Uber consultado el 2 de enero de 2027. Para moverte por La Habana, puedes consultar TriciGo y ver el precio estimado en CUP antes de confirmar.',
  bodyParagraphs: [
    'Si acabas de llegar y no conoces la dirección exacta, ubica en el mapa la entrada de tu alojamiento. Comprueba la calle y la esquina más cercana. En una zona peatonal, elige un punto al que pueda llegar el vehículo.',
    'Con la recogida y el destino marcados, compara las opciones para ese recorrido. Si vas solo y con poco equipaje, consulta Moto. Para un trayecto corto por el barrio, revisa Triciclo. Si llevas maletas, compara Auto y Confort.',
    'La oferta de conductores cambia según el lugar y la hora. TriciGo funciona principalmente en La Habana. Si vas a otra ciudad, comprueba qué opciones aparecen para tu punto de partida.',
  ],
  faqs: [
    {
      q: '¿Cómo pido un taxi en La Habana desde la web?',
      a: 'Pulsa «Pedir un viaje con TriciGo», marca los dos puntos en el mapa y elige el vehículo. Verás el precio estimado en CUP antes de confirmar. Cuando un conductor acepte podrás seguir su llegada.',
    },
    {
      q: '¿Cómo se calcula el precio?',
      a: 'Influyen la hora del viaje, el vehículo, la distancia y la duración. Si la espera supera los minutos sin costo, el importe puede aumentar. El mal tiempo también puede cambiar el precio.',
    },
    {
      q: '¿Necesito una tarjeta para pagar el viaje?',
      a: 'Puedes pagar en efectivo al conductor o usar el saldo de tu billetera TriciCoin. Revisa la forma de pago elegida antes de confirmar.',
    },
  ],
};
