// The home FAQ, shown by the accordion in HomeClient. No FAQPage JSON-LD: Google
// no longer shows it (TG-127). Spanish (canonical locale).
// Answers describe only real, shipped features.

import { COVERAGE_PATH } from './coverageClaim';

export interface HomeFaq {
  q: string;
  a: string;
  /** A link shown after the answer. */
  link?: { href: string; label: string };
}

export const HOME_FAQS: HomeFaq[] = [
  {
    q: '¿Cómo funciona TriciGo?',
    a: 'Descarga la app, ingresa tu destino, elige entre triciclo, moto o auto, y revisa el precio. El viaje se confirma cuando un conductor acepta. Desde ese momento puedes seguir su llegada en el mapa.',
  },
  {
    q: '¿En qué ciudades opera TriciGo?',
    a: 'Hoy funcionamos sobre todo en La Habana. En el resto de Cuba el servicio está empezando y depende de que haya conductores cerca: abre la app para ver si hay conductores en tu zona.',
    // Where the service runs, explained on /transporte (TG-124).
    link: { href: COVERAGE_PATH, label: 'Dónde funcionamos' },
  },
  {
    q: '¿Cuánto cuesta un viaje?',
    a: 'El monto depende de la distancia, el tipo de vehículo, la hora y, con mal tiempo, un recargo que ves antes de confirmar. El total puede variar por la espera adicional o las paradas que aceptes.',
  },
  {
    q: '¿Necesito tarjeta de crédito para viajar?',
    a: 'No. Puedes pagar tus viajes en efectivo, sin tarjeta. También puedes usar saldo TriciCoin. El pago con tarjeta para recargar desde la web se realiza fuera de Cuba.',
  },
  {
    q: '¿Cómo pago mi viaje?',
    a: 'Elige entre los métodos de pago que aparecen al pedir el viaje. Si usas pago mixto, revisa qué parte corresponde al saldo TriciCoin y cuál debes pagar en efectivo.',
  },
  {
    q: '¿Qué herramientas de seguridad tengo?',
    a: 'En la app puedes comprobar los datos del conductor, compartir el recorrido y acceder a SOS desde Seguridad. Sin conexión, la ubicación y los avisos pueden tardar en llegar.',
  },
  {
    q: '¿Puedo pedir un viaje desde la web?',
    a: 'Sí. Entra a tricigo.com con tu cuenta, elige el origen y el destino, mira el precio estimado y pide el viaje. Una vez aceptado, puedes seguir el recorrido en el mapa de la web.',
  },
  {
    q: '¿Puedo enviar paquetes con TriciGo?',
    a: 'Sí. Con el servicio de mensajería envías paquetes, documentos o encargos de un punto a otro de la ciudad, con foto de entrega y un código de confirmación para quien recibe.',
  },
];
