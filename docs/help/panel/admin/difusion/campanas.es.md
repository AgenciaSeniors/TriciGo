---
{
  "title": "Revisar a quién llegará una campaña y cuándo puedes cancelarla",
  "date": "2026-12-23",
  "audience": "panel/admin",
  "features": [
    "panel-campaigns"
  ],
  "screens": [
    "apps/admin/src/app/campaigns/page.tsx",
    "apps/admin/src/app/segments/page.tsx"
  ]
}
---

1. En **Crecimiento**, abre **Segmentos** para comprobar el grupo de pasajeros. Elige el grupo y pulsa **Ver usuarios**. La tabla muestra **Correo confirmado**. Para saber quién acepta novedades, pulsa **Exportar CSV**: el archivo trae la columna **Acepta novedades**. Tener un correo confirmado no implica haber aceptado recibir novedades.
2. En **Campañas**, busca el nombre y revisa **Segmento**, **Canal**, **Estado** y **Programada para**. La lista anterior solo sirve de referencia. El sistema vuelve a calcular el grupo al enviar. Si la campaña es para conductores, la lista de pasajeros no sirve para comprobar su alcance.
3. Si necesitas detener una campaña **Programada**, comprueba el nombre y el título del mensaje en la misma fila antes de elegir **Cancelar**. Como administrador, puedes cancelar incluso una campaña de otra persona. Confirma con **Sí, cancelar campaña** solo si corresponde y verifica que aparezca **Cancelada**.

Si el envío ya empezó, no puedes detenerlo desde aquí. Consulta el estado y **Enviados**. Esa cifra no indica cuántas personas leyeron el mensaje.

**Código promocional (opcional)** solo ofrece códigos públicos, aprobados y activos que se pueden usar a la hora del envío. El sistema lo comprueba otra vez al guardar y justo antes de enviar. Si el código ya no sirve, la campaña no sale por ningún canal y la lista muestra **Falló** con el motivo. Mientras la campaña está programada, ese código no se puede eliminar. El código solo aparece en el correo: para una campaña push, escríbelo en el mensaje.

**Por provincia de recogida** agrupa a los pasajeros según la provincia donde pidieron su viaje más reciente. Puede no ser donde viven. **Desconocida (sin pedidos)** reúne a quienes nunca pidieron y a los pocos que pidieron fuera de las 16 provincias.
