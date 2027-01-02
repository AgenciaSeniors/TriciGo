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
    metaTitle: 'App para pedir un triciclo en Cuba',
    metaDescription:
      'Pide un triciclo en Cuba con TriciGo. Consulta precios por horario, revisa el estimado en CUP y elige entre efectivo y TriciCoin antes de confirmar.',
    h1: 'Pide un triciclo en Cuba',
    intro:
      'Marca dónde te recogemos y adónde vas. La app de TriciGo te muestra el precio estimado en CUP antes de confirmar.',
    faqs: [
      {
        q: '¿Puedo pedir un triciclo desde la web?',
        a: 'Sí. Pulsa «Pedir un viaje» al inicio de esta página. Se abrirá la reserva con Triciclo seleccionado. Indica la recogida y el destino para consultar tu recorrido.',
      },
      {
        q: '¿De qué depende el precio del triciclo?',
        a: 'Influyen la hora, la distancia y la duración del recorrido. La app te muestra el estimado antes de confirmar. El mal tiempo y la espera que supere los minutos sin costo pueden aumentar el importe.',
      },
      {
        q: '¿Qué hago si no aparece un triciclo cerca?',
        a: 'Comprueba que el punto de recogida esté en la calle correcta. La disponibilidad cambia según la zona y la hora. Puedes volver a intentarlo más tarde o consultar el estimado de otro vehículo para el mismo trayecto.',
      },
      {
        q: '¿Cómo pago el viaje en triciclo?',
        a: 'Puedes pagar en efectivo al conductor o usar el saldo de tu billetera TriciCoin. Si eliges TriciCoin, revisa el saldo en la app antes de pedir el viaje.',
      },
      {
        q: '¿Cómo reconozco a mi conductor?',
        a: 'Cuando acepte el viaje, sigue su llegada en el mapa. Antes de subir, compara los datos del conductor y del vehículo con los que aparecen en la app. Si algo no coincide, evita subir y contacta con soporte.',
      },
      {
        q: '¿Puedo compartir el recorrido con mi familia?',
        a: 'Sí. Durante el viaje, usa la opción de compartir en la app y envía el enlace a alguien de confianza para que pueda seguir tu recorrido en el mapa.',
      },
    ],
  },
  moto: {
    metaTitle: 'Mototaxi en La Habana: pide tu moto en la app',
    metaDescription:
      'Pide un mototaxi en La Habana con TriciGo. Consulta el precio estimado en CUP, elige cómo pagar y descubre cómo pedir una motorina en otras zonas de Cuba.',
    h1: 'Mototaxi en La Habana',
    intro:
      '¿Vas solo y con poco equipaje? Elige Moto en TriciGo y revisa el precio estimado en CUP antes de confirmar tu viaje.',
    faqs: [
      {
        q: '¿Cómo pido una motorina desde la web?',
        a: 'Pulsa «Pedir un viaje» al inicio de esta página. La reserva se abre con Moto seleccionada. Indica dónde estás y adónde vas. Antes de confirmar, revisa el recorrido y el precio estimado.',
      },
      {
        q: '¿De qué depende el precio de la moto?',
        a: 'Cada horario tiene un precio mínimo. El estimado que ves antes de confirmar también tiene en cuenta la distancia y la duración del trayecto. El mal tiempo y la espera que supere los minutos sin costo pueden aumentar el importe.',
      },
      {
        q: '¿Podemos viajar dos pasajeros en la misma moto?',
        a: 'La moto lleva a un pasajero además del conductor. Si vas con otra persona, consulta las opciones de auto para viajar juntos.',
      },
      {
        q: '¿Cómo pago el mototaxi?',
        a: 'Puedes pagar en efectivo al conductor o usar TriciCoin. Si prefieres pagar con la billetera, comprueba tu saldo y revisa el método de pago elegido antes de confirmar.',
      },
      {
        q: '¿Qué hago si no hay motos cerca?',
        a: 'Revisa que el punto de recogida esté en la calle correcta. Si no hay conductores cerca, puedes consultar el estimado de otro vehículo para la misma ruta o intentarlo más tarde.',
      },
      {
        q: '¿Qué reviso antes de subir a la moto?',
        a: 'Compara los datos del conductor y la chapa de la moto con los que aparecen en la app. Si no coinciden, evita subir y contacta con soporte. Antes de salir, comprueba que el casco te quede bien ajustado y abrochado.',
      },
      {
        q: '¿Puedo compartir mi viaje con otra persona?',
        a: 'Sí. Abre el viaje en curso en la app y usa la opción de compartir. Envía el enlace a alguien de confianza para que pueda seguir tu recorrido en el mapa.',
      },
    ],
  },
  auto: {
    metaTitle: 'App para pedir un auto en Cuba: Auto y Confort',
    metaDescription:
      'Pide un auto en Cuba con TriciGo. Compara Auto y Confort, consulta el precio estimado en CUP y elige dónde esperar tu carro en La Habana y otras ciudades.',
    h1: 'Pide un auto en Cuba',
    intro:
      '¿Viajas con alguien o llevas maletas? Compara Auto y Confort en TriciGo y revisa el precio estimado en CUP antes de confirmar.',
    faqs: [
      {
        q: '¿Cómo pido un carro en La Habana desde la web?',
        a: 'Pulsa «Pedir un viaje». La reserva se abre con Auto seleccionado. Marca la recogida y el destino en el mapa, revisa el estimado en CUP y confirma cuando estés listo.',
      },
      {
        q: '¿De qué depende el precio del auto?',
        a: 'Influyen la categoría, la hora en Cuba, la distancia y la duración del recorrido. La app muestra el estimado antes de confirmar. El mal tiempo y la espera que supere los minutos sin costo pueden aumentar el importe.',
      },
      {
        q: '¿Puedo elegir un almendrón al reservar?',
        a: 'Al reservar eliges Auto o Confort. El modelo del carro depende del conductor que acepte el viaje. Elegir una categoría no garantiza un auto clásico.',
      },
      {
        q: '¿Qué hago si llevo varias maletas?',
        a: 'Ten en cuenta cuántas personas viajan y el tamaño de las maletas. El espacio del maletero varía de un carro a otro. Cuando un conductor acepte, confirma con él si cabe todo antes de salir.',
      },
      {
        q: '¿Cómo pago el viaje?',
        a: 'Puedes pagar al conductor en efectivo al terminar el recorrido o usar el saldo de tu billetera TriciCoin. Revisa el método de pago antes de confirmar.',
      },
      {
        q: '¿Cómo identifico el auto que viene a buscarme?',
        a: 'Sigue la llegada en el mapa y compara la chapa y los datos del conductor con los que ves en la app. Si no coinciden, evita subir y contacta con soporte.',
      },
      {
        q: '¿Qué hago si no encuentro un auto cerca?',
        a: 'Comprueba que la recogida esté en la calle correcta. Si una categoría no tiene conductores cerca, consulta la otra para el mismo trayecto o vuelve a intentarlo más tarde.',
      },
    ],
  },
  mensajeria: {
    metaTitle: 'Mensajería en La Habana: envía paquetes en la app',
    metaDescription:
      'Envía documentos o paquetes en La Habana con TriciGo. Consulta el precio estimado en CUP y sigue la entrega en el mapa. Revisa la cobertura en tu zona de Cuba.',
    h1: 'Envía un paquete en La Habana',
    intro:
      'Para pedir mensajería en La Habana, marca dónde recoger y entregar el paquete. Consulta la disponibilidad en tu zona y el precio estimado en CUP antes de confirmar.',
    faqs: [
      {
        q: '¿Qué puedo enviar?',
        a: 'Puedes mandar documentos, compras y paquetes dentro de tu ciudad. Describe qué mandas e indica el nombre y el teléfono del destinatario. El peso y las medidas son opcionales.',
      },
      {
        q: '¿Cómo elijo el vehículo para mi envío?',
        a: 'Ten en cuenta el tamaño y la forma del paquete. Para un sobre puedes consultar la opción de moto. Si llevas una caja voluminosa, revisa las otras opciones de mensajería y confirma que quepa en el vehículo.',
      },
      {
        q: '¿Cómo indico dónde entregar el paquete?',
        a: 'Si envías una compra de Centro Habana a El Vedado, marca primero el comercio y después la entrada donde la recibirá el destinatario. Comprueba el municipio y la esquina de cada punto para evitar confusiones.',
      },
      {
        q: '¿De qué depende el precio del envío?',
        a: 'Del vehículo, la hora, la distancia y la duración del recorrido. Ves el estimado en CUP antes de confirmar. El precio puede aumentar por mal tiempo o si la espera supera los minutos sin costo.',
      },
      {
        q: '¿Cómo sé que el paquete llegó?',
        a: 'Puedes seguir el envío en el mapa. Al recibir el paquete, el destinatario da el código de entrega al mensajero y este toma una foto de la entrega.',
      },
      {
        q: '¿Puedo pedir mensajería fuera de La Habana?',
        a: 'Marca ambos puntos en tu ciudad y consulta si hay mensajeros cerca. La disponibilidad cambia según la zona y el horario.',
      },
    ],
  },
};
