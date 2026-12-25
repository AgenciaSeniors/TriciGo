# Privacy text for the passenger assistant (TG-38)

The privacy policy lives in the database (`cms_content`, page `privacy`) and is edited in the panel. This is
the paragraph to add before `rider_assistant_mode` leaves `off`. Eduardo approved it on
2026-12-25, to be published without a lawyer: the company has none. It follows the one of the drivers (`driver-assistant.md`).

## Español

**Asistente automático para pasajeros.** En la app puedes hacerle preguntas a un asistente automático. No es
una persona: contesta un programa de inteligencia artificial. Para contestarte, el programa usa lo que
escribes, incluidos los lugares que le digas para calcular un precio, y algunos datos de tu cuenta: tus
viajes recientes y programados, con su fecha, su precio, la forma de pago y por qué se canceló alguno, sin
direcciones ni conductores (sí el tipo de vehículo, y si era un envío o para otra persona); y tu saldo con tus últimos movimientos. No le enviamos tu nombre, tu teléfono ni
tus lugares guardados. No escribas ahí datos que no quieras compartir. El programa funciona en servidores de
Scaleway, en Francia, que no guarda la conversación ni la usa para entrenar modelos. TriciGo guarda la
conversación 90 días para que puedas retomarla, para revisar que las respuestas sean correctas y para ayudarte
si pides hablar con una persona. El equipo de TriciGo puede leerla. Usarlo es opcional: siempre puedes escribir
a soporte.

## English

**Automatic assistant for passengers.** In the app you can ask questions to an automatic assistant. It is not a
person: an artificial intelligence program answers. To answer you, the program uses what you write, including
the places you name to work out a price, and some data of your account: your recent and scheduled trips, with
their date, price, way of payment and why one was cancelled, without addresses or drivers (the type of vehicle, yes, and whether it was a delivery or for somebody else); and your balance with
its latest movements. We do not send it your name, your phone or your saved places. Do not write there anything
you would rather not share. The program runs on servers of Scaleway, in France, which does not keep the
conversation or use it to train models. TriciGo keeps the conversation for 90 days so you can pick it up again,
to check that the answers are correct and to help you if you ask for a person. The TriciGo team can read it.
Using it is optional: you can always write to support.

## To check before publishing

- The list of data: it is what `supabase/functions/driver-assistant/rider/facts.ts` gives the model. A new fact
  there changes this text.
- The same about Scaleway as in the one of the drivers.
