---
{
  "title": "Confirmar la recogida o la llegada al destino",
  "date": "2026-12-23",
  "audience": "pasajero",
  "features": [
    "arrival-confirmation"
  ],
  "screens": [
    "apps/client/app/(tabs)/index.tsx",
    "apps/web/src/app/track/[id]/page.tsx"
  ]
}
---

Si el GPS ubica al conductor lejos del punto, TriciGo te pregunta a ti antes de dejarle marcar la llegada. La pregunta sale en el viaje activo de la app o en el seguimiento de la web. Léela bien antes de responder.

- **¿Tu conductor está aquí?** Toca **Sí, lo veo** solo si lo ves. Si no, toca **No lo veo**. Si esta pregunta sale al final del viaje, responde que sí solo si ya llegaste a tu destino.
- **¿Ya llegaste a tu destino?** Toca **Sí, ya llegué** solo cuando hayas llegado. Si sigues en camino, toca **Todavía no**.
- **¿Llegaste a tu destino?** Esta pregunta muestra el precio aproximado: puede sumar la espera en la recogida. Si tocas **Sí, llegué**, el viaje se cierra y se cobra. Si todavía no llegaste, toca **No, todavía no**.

Si enviaste un paquete, pregúntale primero a quien lo recibe.

## Si respondiste que no

Llama al conductor o escríbele por el [chat](chat.es.md). Si la pantalla dice **Le avisamos a tu conductor que todavía no lo ves**, no tienes que repetir la respuesta. Si dice que no pudimos avisarle, tu respuesta no le llegó. Puedes confirmar después si la pregunta sigue en pantalla.

## Si el conductor se quedó sin GPS

En la app verás **Conductor sin GPS**. Toca **Continuar igual** para seguir y ponerse de acuerdo por chat o por llamada, o **Cancelar viaje** para cancelarlo sin cargo. En la web, ese botón dice **Cancelar sin cargo**.
