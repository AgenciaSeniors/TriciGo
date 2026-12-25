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
    a: 'Descarga la app, ingresa tu destino, elige entre triciclo, moto o auto, y confirma tu viaje. Un conductor cercano te recoge y sigues el recorrido en el mapa en vivo.',
  },
  {
    q: '¿En qué ciudades opera TriciGo?',
    a: 'Hoy funcionamos sobre todo en La Habana. En el resto de Cuba el servicio está empezando y depende de que haya conductores cerca: abre la app para ver si hay conductores en tu zona.',
    // Where the service runs, explained on /transporte (TG-124).
    link: { href: COVERAGE_PATH, label: 'Dónde funcionamos' },
  },
  {
    q: '¿Cuánto cuesta un viaje?',
    a: 'Siempre ves el precio estimado antes de confirmar, así sabes cuánto vas a pagar y nadie te clava. El monto depende de la distancia, el tipo de vehículo, la hora y, con mal tiempo, un recargo que ves antes de confirmar.',
  },
  {
    q: '¿Necesito tarjeta de crédito para viajar?',
    a: 'No. Puedes pagar tus viajes en efectivo, sin tarjeta. Si prefieres pagar sin efectivo, cargas saldo TriciCoin desde la app (esa recarga sí se hace con tarjeta) y el viaje se descuenta solo.',
  },
  {
    q: '¿Cómo pago mi viaje?',
    a: 'En efectivo, con saldo TriciCoin o de forma mixta. Un TriciCoin equivale a un peso, así que lo que cargas es lo que vale.',
  },
  {
    q: '¿Es seguro viajar con TriciGo?',
    a: 'Sí. La app incluye botón SOS, seguimiento en tiempo real, contactos de confianza que pueden ver tu recorrido y verificación de los conductores antes de manejar.',
  },
  {
    q: '¿Puedo pedir un viaje desde la web?',
    a: 'Sí. Entra a tricigo.com con tu cuenta, elige el origen y el destino, mira el precio estimado y pide el viaje. Después sigues el recorrido en el mapa, igual que en la app.',
  },
  {
    q: '¿Puedo enviar paquetes con TriciGo?',
    a: 'Sí. Con el servicio de mensajería envías paquetes, documentos o encargos de un punto a otro de la ciudad, con foto de entrega y un código de confirmación para quien recibe.',
  },
];
