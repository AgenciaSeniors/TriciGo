// Per-service landing-page copy, keyed by service slug.
//
// TG-129: one short H1 and one intro per service, no filler paragraphs. The
// prices come from the database (components/PublicFares.tsx), never from this
// text. No vehicle, capacity or fixed-price claims that operations has not
// confirmed: nothing here says a vehicle is electric, fits a group or that the
// price shown is the final amount (waiting time and weather can add to it).

import type { ServiceContent } from './services';

export const SERVICE_CONTENT: Record<string, ServiceContent> = {
  triciclo: {
    metaTitle: 'Triciclo en Cuba: pídelo en la app',
    metaDescription:
      'Pide un triciclo en Cuba con TriciGo. Ves el precio estimado en CUP antes de confirmar y sigues a tu conductor en el mapa.',
    h1: 'Pide un triciclo en Cuba',
    intro:
      'Con TriciGo pides un triciclo desde el celular para moverte por la ciudad. Ves el precio estimado en CUP antes de confirmar y sigues a tu conductor en el mapa hasta que llega.',
    faqs: [
      {
        q: '¿Cómo pido un triciclo con TriciGo?',
        a: 'Abre la app, marca tu punto de recogida y tu destino, elige Triciclo y confirma. Antes de confirmar ves el precio estimado en CUP, y cuando un conductor acepta lo sigues en el mapa.',
      },
      {
        q: '¿De qué depende el precio del triciclo?',
        a: 'De la hora, la distancia y la duración del viaje. En esta página ves desde cuánto cuesta en cada horario, y en la app ves el estimado de tu viaje antes de confirmar. Si tu conductor te espera más del tiempo sin costo, o hay mal tiempo, el precio puede subir.',
      },
      {
        q: '¿Hay triciclos en mi zona?',
        a: 'Depende de la zona y de la hora. Abre la app y marca tu punto de recogida para ver si hay conductores disponibles antes de salir.',
      },
    ],
  },
  moto: {
    metaTitle: 'Moto en Cuba: pide tu motorina en la app',
    metaDescription:
      'Pide una moto en Cuba con TriciGo. Ves el precio estimado en CUP antes de confirmar y sigues a tu conductor en el mapa.',
    h1: 'Pide una moto en Cuba',
    intro:
      'La moto es la opción para moverte rápido cuando vas solo y con poca carga. Con TriciGo la pides desde el celular, ves el precio estimado en CUP antes de confirmar y sigues a tu conductor en el mapa.',
    faqs: [
      {
        q: '¿Cómo pido una moto con TriciGo?',
        a: 'Abre la app, marca tu punto de recogida y tu destino, elige Moto y confirma. Antes de confirmar ves el precio estimado en CUP, y cuando un conductor acepta lo sigues en el mapa.',
      },
      {
        q: '¿De qué depende el precio de la moto?',
        a: 'De la hora, la distancia y la duración del viaje. En esta página ves desde cuánto cuesta en cada horario, y en la app ves el estimado de tu viaje antes de confirmar. Si tu conductor te espera más del tiempo sin costo, o hay mal tiempo, el precio puede subir.',
      },
      {
        q: '¿Hay motos en mi zona?',
        a: 'Depende de la zona y de la hora. Abre la app y marca tu punto de recogida para ver si hay conductores disponibles antes de salir.',
      },
    ],
  },
  auto: {
    metaTitle: 'Auto por app en Cuba: el almendrón sin regateo',
    metaDescription:
      'Pide un auto en Cuba con TriciGo. Ves el precio estimado en CUP antes de confirmar, sin regatear en la calle, y sigues el viaje en el mapa.',
    h1: 'Pide un auto en Cuba',
    intro:
      'Con TriciGo pides un auto o un auto Confort desde el celular, sin regatear en la esquina. Ves el precio estimado en CUP antes de confirmar y sigues el viaje en el mapa.',
    faqs: [
      {
        q: '¿En qué se diferencia del almendrón de siempre?',
        a: 'En que el precio no se arregla de palabra en la calle. Pides el auto desde la app, ves el estimado en CUP antes de confirmar y sigues el viaje en el mapa.',
      },
      {
        q: '¿De qué depende el precio del auto?',
        a: 'De la hora, la distancia y la duración del viaje. En esta página ves desde cuánto cuesta en cada horario, y en la app ves el estimado de tu viaje antes de confirmar. Si tu conductor te espera más del tiempo sin costo, o hay mal tiempo, el precio puede subir. Los viajes desde o hacia el aeropuerto José Martí tienen un precio mínimo propio.',
      },
      {
        q: '¿Puedo pagar en efectivo?',
        a: 'Sí. Pagas en efectivo al terminar el viaje o con tu saldo TriciCoin en la app, sin tarjeta.',
      },
    ],
  },
  mensajeria: {
    metaTitle: 'Mensajería en Cuba: envía un paquete en la app',
    metaDescription:
      'Envía un paquete dentro de tu ciudad en Cuba con TriciGo. Ves el precio estimado en CUP antes de confirmar y sigues el envío en el mapa.',
    h1: 'Envía un paquete',
    intro:
      'Con la mensajería de TriciGo mandas un paquete, un sobre o un encargo de un punto a otro de tu ciudad. Ves el precio estimado en CUP antes de confirmar y sigues el envío en el mapa hasta que se entrega.',
    faqs: [
      {
        q: '¿Qué puedo enviar?',
        a: 'Paquetes, documentos y encargos de un punto a otro de la misma ciudad. Al pedir el envío indicas qué mandas, su tamaño y su peso, y la app te muestra los vehículos que pueden llevarlo. No hacemos envíos entre provincias ni al extranjero.',
      },
      {
        q: '¿De qué depende el precio del envío?',
        a: 'Del vehículo, la hora, la distancia y la duración. En esta página ves desde cuánto cuesta en cada horario, y en la app ves el estimado de tu envío antes de confirmar.',
      },
      {
        q: '¿Cómo sé que el paquete llegó?',
        a: 'Quien recibe el paquete da un código de entrega al mensajero, y el mensajero toma una foto al entregarlo. Durante el trayecto sigues el envío en el mapa.',
      },
    ],
  },
};
