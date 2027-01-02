# Privacy text for the driver assistant (TG-38)

The privacy policy lives in the database (`cms_content`, page `privacy`) and is edited in the panel.
This is the paragraph at the end of its section 5. Eduardo approved the text on 2026-12-23 and 2026-12-26, decided to
publish it without a lawyer (the company has none), and it is **published since 2026-12-28**. That day he also approved
the sentence about what Scaleway may keep, and Scaleway was added to the providers of section 7: "Scaleway (asistente
automático para conductores, en Francia)" / "Scaleway (automatic assistant for drivers, in France)".

## Español

**Asistente automático para conductores.** En la app del conductor puedes hacerle preguntas a un
asistente automático. No es una persona: contesta un programa de inteligencia artificial. Para
contestarte, el programa usa lo que escribes y algunos datos de tu cuenta de conductor: el estado de
tu solicitud, tus documentos y tu vehículo, con el motivo que escribió el equipo si algo se rechazó;
tu saldo y tus últimos movimientos; tus viajes y ofertas recientes, sin direcciones ni pasajeros,
con la distancia hasta la recogida; cuánto tiempo estuviste en línea y lo que te frena las ofertas,
como los avisos apagados, un descanso o estar fuera de Cuba; lo que elegiste no recibir en
Configuración; tus calificaciones y tus cancelaciones. No le enviamos tu nombre, tu teléfono, tu
dirección, el punto donde estás, la chapa ni las fotos de tus documentos. No escribas ahí datos que
no quieras compartir. El programa funciona en servidores de Scaleway, en Francia, que no usa la
conversación para entrenar modelos ni la guarda, salvo en casos raros: si una pregunta provoca un error
o parece un abuso, puede guardarla hasta dos semanas para investigarlo. TriciGo guarda la conversación 90 días para que puedas
retomarla, para revisar que las respuestas sean correctas y para ayudarte si pides hablar con una
persona. El equipo de TriciGo puede leerla. Usarlo es opcional: siempre puedes escribir a soporte.

## English

**Automatic assistant for drivers.** In the driver app you can ask questions to an automatic
assistant. It is not a person: an artificial intelligence program answers. To answer you, the
program uses what you write and some data of your driver account: the status of your application,
your documents and your vehicle, with the reason the team wrote if something was rejected; your
balance and latest movements; your recent trips and offers, without addresses or passengers, with
the distance to the pickup; how long you were online and what holds your offers back, such as
notifications turned off, a break or being outside Cuba; what you chose not to receive in Settings;
your ratings and your cancellations. We do not send it your name, phone, address, the point where
you are, your plate or the photos of your documents. Do not write there anything you would rather
not share. The program runs on servers of Scaleway, in France, which does not use the conversation
to train models or keep it, except in rare cases: if a question causes an error or looks like abuse, it
may keep it for up to two weeks to investigate. TriciGo keeps the conversation for 90 days so you can pick it up again,
to check that the answers are correct and to help you if you ask for a person. The TriciGo team can
read it. Using it is optional: you can always write to support.

## In the app

Under the button to start, before the first question: "Es un asistente automático, no una persona. El
equipo puede leer la conversación, que se borra a los 90 días."

## When to change it

- If Scaleway changes what it says about the prompts of Generative APIs: that it does not train on them, and that it
  may keep a request for two weeks at most after a rare error or abuse
  (https://www.scaleway.com/en/docs/generative-apis/security/data-privacy/, read on 2026-12-28).
- If another provider answers: this paragraph and the list of section 7.
- The list of data: it is what `supabase/functions/driver-assistant/facts.ts` gives the model. A new
  fact there changes this text.
