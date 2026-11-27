# Soporte: conductores que no pueden entrar a su cuenta

Guía para el equipo de soporte (admins y operadores del panel). Explica qué ve el conductor en la app, qué hacer en el panel y qué significa cada error.

> **Estado (2026-11-27):** esto llega a la app y al panel con la migración 00706 (rama `feat/driver-account-recovery`). Todavía **no está en producción**. Detalle técnico: sección «Conductores que vuelven a registrarse» de `CLAUDE.md`.

## Lo que hay que saber primero

- **La cuenta del conductor es su número de teléfono.** Si entra con otro número, la app le crea una cuenta nueva y vacía y le pide registrarse otra vez. Lo mismo puede pasar si entra con Google.
- **El saldo, los viajes y los documentos están en la cuenta, no en el número.** Pasar la cuenta a otro número no mueve ni pierde nada.
- **Si el conductor tiene el correo confirmado, se recupera solo desde la app**, con un código que le llega al correo. A soporte llegan sobre todo los que no lo tienen confirmado.

## Qué ve el conductor y qué le dices

| Lo que ve en la app | Qué significa | Qué le dices |
|---|---|---|
| «Ese número ya tiene una cuenta» | Escribió un número que ya tiene cuenta (suele pasar después de entrar con Google). | Que toque **«Entrar con ese número»**: le llega un SMS y entra a su cuenta de siempre. |
| «Ya tienes una cuenta de conductor», con el botón **«Recuperar mi cuenta»** | Su carnet ya está en otra cuenta, y esa cuenta tiene el correo confirmado. | Que toque «Recuperar mi cuenta». El código llega al correo que muestra la app (a medias, ej. `ma…@gmail.com`). Que revise también la carpeta de spam. El código vence en 10 minutos. |
| «Ya tienes una cuenta de conductor», solo con **«Escribir a soporte»** | Su carnet ya está en otra cuenta, pero esa cuenta no tiene correo confirmado (o no se puede recuperar desde la app). | Soporte le pasa la cuenta al número nuevo: ver la sección siguiente. |
| «Ese carnet ya está en otra cuenta de conductor» (al enviar la solicitud) | Igual que la fila anterior, pero lo vio al final del registro. | Que vuelva a «Datos personales» para recuperar la cuenta, o se la pasas tú. |
| «Pediste varios códigos seguidos. Espera un rato» | Pidió demasiados códigos: hay 60 segundos entre códigos, como mucho 3 por hora y 10 por día. Una cuenta vieja recibe como mucho 5 códigos de recuperación por día. | Que espere y lo intente más tarde. Si es urgente, se la pasas tú. |
| «Te equivocaste muchas veces con ese código» | Escribió mal el código 5 veces. | Que pida otro código. |
| «No podemos pasarte a tu cuenta desde aquí», «No podemos recuperar esa cuenta desde la app» o «Esta cuenta nueva ya tiene viajes, saldo…» | La app no puede hacerlo sola. | Se la pasas tú, o la escalas (ver los errores del panel). |
| «Tu cuenta tiene un viaje en curso» | La cuenta vieja tiene un viaje sin terminar. | Que lo termine. Si el viaje quedó trabado, resuélvelo desde «Viajes» y que lo intente de nuevo. |
| «No pudimos terminar de pasarte a tu cuenta» | La cuenta vacía ya se borró, pero no se pudieron cerrar las sesiones de la vieja, así que el número no se movió. | Que cierre sesión, entre otra vez con su número nuevo (le llega un SMS) y pida un código nuevo. |
| «Tu cuenta ya está lista», con «Cerrar sesión y entrar» | Se cortó la conexión justo al entrar. La cuenta ya se pasó. | Que cierre sesión y entre con «Continuar con Google» o «Entrar con mi correo», con el correo donde le llegó el código. |

El mensaje de WhatsApp que manda el botón «Escribir a soporte» dice: *«Hola, ya tengo una cuenta de conductor en TriciGo y no puedo entrar. Necesito recuperarla.»*

## Pasar la cuenta a otro número (en el panel)

**Lo pueden hacer los admins y los operadores**, tenga saldo el conductor o no.

**No se puede** si el conductor tiene un viaje en curso (termínalo o cancélalo antes desde «Viajes») ni si su cuenta está bloqueada.

### Antes de tocar nada

1. **El conductor tiene que haber entrado una vez a la app con el número nuevo**, con su código por SMS. Si todavía no lo hizo, pídeselo: sin eso, el panel no deja seguir.
2. **Que te escriba desde el número nuevo.**
3. **Comprueba que es la persona.** El carnet no alcanza, porque mucha gente lo conoce:
   - pídele el número de carnet y compáralo con el de la cuenta (en «Documentos»);
   - **escribe o llama al número viejo** si todavía funciona: si contesta el conductor de verdad y no pidió nada, es un intento de robo de cuenta;
   - **pídele una foto sosteniendo el carnet** y compárala con la foto de los documentos.

### Los pasos

1. Busca la cuenta original: en **Conductores** por el nombre, o en **Usuarios** por el nombre o el número viejo.
2. Abre la ficha del conductor y toca **«Acciones»** (arriba a la derecha) → **«Pasar a otro número»**.
3. Escribe el número nuevo (8 dígitos, ej. `5XXXXXXX`) y toca **«Revisar número»**.
4. El panel muestra **«Esta cuenta tiene ese número y se va a borrar»**, con un nombre y una fecha de creación. Es la cuenta vacía que se creó cuando el conductor entró con el número nuevo, así que la fecha tiene que ser reciente. Si la fecha es vieja o el nombre no tiene nada que ver, para y revisa.
5. Escribe el **motivo**, ej.: *«Cambió de número; comprobado por WhatsApp, número viejo y foto con el carnet»*.
6. Toca **«Pasar al número nuevo»**. Sale: *«Listo. La cuenta vacía que tenía ese número se borró y el conductor ya entra con su número nuevo.»*
7. Dile al conductor que **cierre sesión (o cierre y abra la app) y entre con su número nuevo**: va a llegar a su cuenta de siempre.

Al pasar la cuenta:
- se cierran todas las sesiones del conductor, queda **desconectado** y su teléfono viejo **deja de recibir notificaciones**, por si se perdió o lo robaron. Tiene que conectarse otra vez desde el teléfono nuevo;
- **durante 72 horas la cuenta no puede enviar regalos.** Si el conductor pregunta, es a propósito: es una protección por si el cambio no lo pidió él. Recibir regalos y trabajar sigue normal;
- le llega un **SMS al número viejo** avisando del cambio, y si tiene un correo confirmado, también un correo;
- el cambio queda registrado con quién lo hizo y el motivo.

**Esto queda registrado a tu nombre.** Mover una cuenta a un número que no es del conductor es robarle la cuenta, y se nota: el dueño recibe el SMS, los regalos quedan congelados y el registro dice quién lo hizo.

## Errores del panel y qué hacer

| Mensaje | Qué hacer |
|---|---|
| «Ese número todavía no entró a TriciGo…» | Pídele que entre una vez con el número nuevo (le llega un SMS) y vuelve a tocar «Revisar número». También sale si escribiste mal el número. |
| «El número nuevo ya tiene una cuenta con datos, así que no se borra:» (con los motivos) | La cuenta del número nuevo tiene viajes, saldo, movimientos, pagos, una empresa, una solicitud de conductor enviada, o está bloqueada. El botón no la borra: escala el caso al equipo de desarrollo. **No apruebes esa cuenta nueva.** |
| «El conductor tiene un viaje en curso» | Termínalo o cancélalo desde «Viajes» y vuelve a intentarlo. |
| «La cuenta del conductor está bloqueada» | No se mueve una cuenta bloqueada. Si el bloqueo ya no corresponde, desbloquéala primero (o escálalo). |
| «La cuenta vacía se borró, pero no se pudieron cerrar las sesiones del conductor…» | El número no se movió. Pídele que entre otra vez con el número nuevo y repite desde «Revisar número». Si se repite, escálalo. |
| «La cuenta de ese número cambió desde que la revisaste» | Toca «Revisar número» otra vez y vuelve a comprobar lo que muestra. |
| «El conductor ya tiene ese número» | No hay nada que pasar: que entre con ese número. |
| «Ese número no es un móvil cubano» | Revisa el número: 8 dígitos que empiezan con 5 o 6. |
| «Es una cuenta del equipo» | Las cuentas del panel no se cambian desde aquí: escálalo. |
| «La cuenta vacía se borró, pero el número no llegó a la cuenta del conductor…» | **Reintentar enseguida no funciona**, porque ya no hay ninguna cuenta con ese número. Pídele al conductor que entre otra vez a la app con el número nuevo (le llega otro SMS) y repite desde «Revisar número»: el panel vuelve solo a ese paso. Es un error raro. |
| «No se pudo borrar la cuenta vacía…» o «No se pudo pasar la cuenta al número nuevo» | Espera un minuto e inténtalo otra vez. Si se repite, escálalo. |

## Al aprobar conductores nuevos

- En **«Documentos»** aparece **«Número de carnet que escribió el conductor»**. Compáralo con la foto del carnet y marca **«El número coincide con la foto del carnet»**. Sin esa casilla, el panel no deja aprobar.
- Un conductor que todavía no envió su solicitud no reserva su carnet: dos personas pueden tener un borrador con el mismo número, y el sistema frena al segundo que intenta **enviar** la solicitud («Ese carnet ya está en otra cuenta de conductor»). Si alguien escribe que no puede enviar su solicitud por eso y la otra cuenta es de otra persona, revisa las dos.
- Si arriba aparece en rojo **«Este carnet también está en otra cuenta de conductor»**, **no apruebes**. Lo más probable es que sea la misma persona con un número nuevo: abre la cuenta original desde el enlace del aviso y usa «Pasar a otro número». Si son personas distintas (un error al escribir el carnet, o alguien usando un carnet ajeno), investiga antes de seguir.

## Un número que vuelve a otra persona

Los bonos de una sola vez (la bienvenida, el bono de aprobación del conductor, los referidos) van atados al **teléfono**, no a la cuenta. Si ETECSA le da a otra persona un número que ya tuvo un conductor, esa persona no cobra esos bonos: el número ya los cobró. Si alguien pregunta por eso, escálalo.

## Para que no vuelva a pasar

Pídeles a los conductores que **confirmen su correo**: en el inicio o en el perfil, «Confirmar correo», y escriben el código que les llega. Con el correo confirmado:
- «Entrar con mi correo» funciona;
- Google con ese Gmail los lleva a su cuenta;
- si cambian de número, se recuperan solos desde la app, sin escribir a soporte.
