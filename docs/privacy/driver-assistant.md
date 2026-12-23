# Privacy text for the driver assistant (TG-38): draft, to be approved

The privacy policy lives in the database (`cms_content`, page `privacy`) and is edited in the panel.
This is the paragraph to add before the assistant is turned on. It is a proposal: Eduardo approves
the text, and a lawyer should read it because the provider is in the European Union.

## Español

**Asistente automático para conductores.** En la app del conductor puedes hacerle preguntas a un
asistente automático. No es una persona: contesta un programa de inteligencia artificial. Para
contestarte, el programa usa lo que escribes y algunos datos de tu cuenta de conductor: el estado de
tu solicitud, tus documentos y tu vehículo, con el motivo que escribió el equipo si algo se rechazó; tu
saldo y tus últimos movimientos; tus viajes y ofertas recientes, sin direcciones ni pasajeros; tus
calificaciones y tus cancelaciones. No le enviamos tu nombre, tu teléfono, tu dirección, la chapa ni las
fotos de tus documentos. No escribas ahí datos que no quieras compartir. El programa funciona en
servidores de Scaleway, en Francia, que no guarda la conversación ni la usa para entrenar modelos. TriciGo guarda la conversación 90 días para que puedas retomarla,
para revisar que las respuestas sean correctas y para ayudarte si pides hablar con una persona. El
equipo de TriciGo puede leerla. Usarlo es opcional: siempre puedes escribir a soporte.

## English

**Automatic assistant for drivers.** In the driver app you can ask questions to an automatic assistant.
It is not a person: an artificial intelligence program answers. To answer you, the program uses what
you write and some data of your driver account: the status of your application, your documents and your
vehicle, with the reason the team wrote if something was rejected; your balance and latest movements;
your recent trips and offers, without addresses or passengers; your ratings and your cancellations. We
do not send it your name, phone, address, plate or the photos of your documents. Do not write there
anything you would rather not share. The program runs on servers of Scaleway, in France, which does not
keep the conversation or use it to train models. TriciGo keeps the conversation for 90
days so you can pick it up again, to check that the answers are correct and to help you if you ask for a
person. The TriciGo team can read it. Using it is optional: you can always write to support.

## In the app

Under the button to start, before the first question: "Es un asistente automático, no una persona. El
equipo puede leer la conversación, que se borra a los 90 días."

## To check before publishing

- That Scaleway's contract still says that it does not keep or train on the prompts of Generative APIs
  (read on 2026-12-23).
- The list of data: it is what `supabase/functions/driver-assistant/facts.ts` gives the model. A new
  fact there changes this text.
