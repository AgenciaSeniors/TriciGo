# QA: mapa sin conexión (pasajero y conductor)

Prueba en el teléfono de los paquetes de mapa de las dos apps (TG-8, decisión D22). Las dos comparten la lógica:

- `packages/utils/src/offlineRegion.ts`: qué hacer (función pura).
- `packages/utils/src/offlineMapSync.ts`: cómo se hace, paso a paso.
- `apps/<app>/src/hooks/useDynamicOfflineMap.ts`: de dónde salen la posición, el tema y la conexión en cada app.

**Cuándo correrla:** después de cambiar cualquiera de esos archivos, el estilo que dibuja un `RideMapView`, `OFFLINE_MAP_REVISION` o la versión de `@rnmapbox/maps`.

**Cuánto lleva:** unos 40 minutos por app. Lo mínimo antes de un OTA son los pasos 2, 3, 4 y 9.

## Por qué está armada así

Mapbox guarda mapa en dos lugares:

| | Qué es |
|---|---|
| **Paquetes** | Lo que bajamos a propósito: la zona de la persona (unos 13 km de lado), zoom 10 a 16. Es lo que se prueba aquí. |
| **Caché del mapa** | Lo que el mapa ya pidió con señal. Se llena sola y no la controlamos. |

Si abres el mapa sin señal donde acabas de estar, ves calles **aunque los paquetes no sirvan**: salen de la caché. Así estuvo el conductor hasta #974, con paquetes en un estilo que ningún mapa dibujaba. Por eso el paso 3 va a un barrio que la caché nunca vio y después a uno que tiene que quedar vacío. **Sin esas dos cosas la prueba no prueba nada.**

## 0. Preparar

- Emulador `tricigo-test` con el dev client de la app conectado a Metro (`CLAUDE.md`, «Rondas de prueba en el emulador»). Cortar la señal con `iptables` deja vivo a Metro. El modo avión no.
- Metro con `--clear` la primera vez que traes esta rama: `@tricigo/utils` tiene rutas nuevas en su `exports`.
- En un teléfono real sin root, usa un build con el JavaScript adentro (tienda o `preview`) y modo avión: el dev client no arranca sin Metro.
- Sesión iniciada en la app. Las cuentas de las tiendas (María y Carlos) las usa solo Eduardo.
- El conductor baja paquetes desde que un mapa suyo está en pantalla, en el estilo que ese mapa dibuja. Sin ningún mapa abierto no baja nada y en desarrollo sale `waiting { why: 'no-style' }`. Con el mapa de antes de TG-8, en esta guía donde dice `theme: 'light'` o `'dark'` sale `'navigation-night-v1'`, y el paso 4 no aplica.

En todo lo que sigue, `app.tricigo.client` es el pasajero y `app.tricigo.driver`, el conductor.

```bash
adb root
```

```bash
adb logcat -c
```

```bash
adb logcat -s ReactNativeJS | grep --line-buffered OfflineMap
```

Deja esa ventana abierta. En PowerShell, el filtro es `| Select-String OfflineMap`. Las líneas de esta guía salen también en un build de tienda, con la fecha adelante. Las que dicen **solo en desarrollo** (`waiting`, `the SDK said`) necesitan Metro sin `--no-dev`.

Para abrir la app cada vez: `python scripts/qa/adb_ui.py open client` (o `driver`). La app del pasajero tiene que estar en Apariencia, «Sistema», para que siga al teléfono.

Cortar la señal sin cortar Metro:

```bash
adb shell "iptables -I OUTPUT -p tcp --dport 443 -j REJECT; ip6tables -I OUTPUT -p tcp --dport 443 -j REJECT; iptables -I OUTPUT -p udp --dport 443 -j REJECT; ip6tables -I OUTPUT -p udp --dport 443 -j REJECT"
```

Devolverla:

```bash
adb shell "iptables -D OUTPUT -p tcp --dport 443 -j REJECT; ip6tables -D OUTPUT -p tcp --dport 443 -j REJECT; iptables -D OUTPUT -p udp --dport 443 -j REJECT; ip6tables -D OUTPUT -p udp --dport 443 -j REJECT"
```

La app tarda hasta un minuto en enterarse, porque NetInfo vuelve a medir cada tanto.

**Corta también UDP 443.** Mapbox baja las teselas por QUIC (HTTP/3 sobre UDP). El 24/12, con el corte solo en TCP, el conductor bajó el paquete entero (22,4 MB en 185 s) con el corte puesto y sin ningún fallo: la prueba no probaba nada. Antes de cortar, `adb shell "cat /proc/net/udp /proc/net/udp6 | grep -ci ':01BB '"` cuenta las conexiones QUIC abiertas (había 3 o 4).

**Si la app habla con Supabase por un proxy en la PC** (`adb reverse` a un puerto local, como en las rondas de emulador con datos de producción de solo lectura), corta también el proxy. NetInfo mide la señal contra `<SUPABASE_URL>/auth/v1/health`, y ese pedido va por el túnel de adb, no por el 443 del teléfono: la app nunca pierde la señal y todo fallo sale `reason: 'other'`. Con el proxy de las rondas, la regla `down` al principio del archivo de control corta todas sus conexiones.

Empezar de cero **sin cerrar la sesión** (`pm clear` también sirve, pero obliga a pedir otro código por SMS):

```bash
adb shell "am force-stop app.tricigo.client; rm -rf /data/data/app.tricigo.client/files/.mapbox"
```

## 1. Lugares

`geo fix` recibe primero la longitud.

| Lugar | Comando | Para qué |
|---|---|---|
| El Capitolio | `adb emu geo fix -82.3666 23.1357` | Donde empieza todo |
| Marianao | `adb emu geo fix -82.4300 23.0800` | La **misma** zona, a unos 9 km: la caché no la vio |
| Miramar | `adb emu geo fix -82.4500 23.1150` | La zona de al lado: baja otro paquete |
| Santiago | `adb emu geo fix -75.8294 20.0217` | Otra punta del país: sin señal tiene que quedar vacío |

El pasajero toma la posición que dejan sus pantallas: después de cada `geo fix`, toca el botón de ubicación del inicio. El conductor la sigue solo.

**Una zona nueva se baja cuando la persona lleva 15 minutos en ella**, no apenas entra. Cuenta el tiempo con la app abierta y también el que estuvo cerrada, si al volver el GPS da una posición de la misma zona. Quien vuelve a una zona antes de una hora sigue la cuenta donde estaba. Terminar un paquete a medias no espera.

Para no esperar en el emulador, con la app abierta y ya en la zona, adelanta el reloj 20 minutos y da una posición un poco distinta. La cuenta toma ese tiempo como si la app hubiera estado dormida:

```bash
adb shell 'date @$(($(date +%s)+1200))'
```

```bash
adb emu geo fix -82.3660 23.1350
```

Esa posición es la del Capitolio: en otra zona, cambia los últimos números de la suya. En el pasajero, toca después el botón de ubicación. Hace falta una vez por zona: borrar la carpeta de los mapas no borra la cuenta.

## 2. Baja el paquete del tema que se usa

Desde cero, con señal, en el Capitolio y en tema claro:

```bash
adb shell cmd uimode night no
```

Abre la app. La primera línea sale en menos de 45 segundos. Las otras dos, a los 15 minutos o después de adelantar el reloj (paso 1):

```
[OfflineMap] packs on this phone { complete: 0, half: 0, styles_drawn: 'none', tile_packs: 0 }
[OfflineMap] downloading { theme: 'light', resumed: false, tile_packs: 7 }
[OfflineMap] pack ready { theme: 'light', mb: …, downloaded_mb: …, seconds: …, resumed: false }
```

`tile_packs: 7` es la señal de que corre este código en esta zona. **Anota `mb`, `downloaded_mb` y `seconds`** (paso 9).

Repítelo desde cero con el teléfono en oscuro (`adb shell cmd uimode night yes`): la primera línea de descarga tiene que decir `theme: 'dark'`, y nunca `'light'`. Era el fallo de #1930.

**De paso no se baja nada.** Ve a Miramar, a Santiago y al Capitolio, unos dos minutos en cada uno y sin tocar el reloj: no puede salir ninguna línea `downloading`. En desarrollo sale `waiting { why: 'just-arrived' }`.

Deja pasar tres minutos sin moverte: no puede haber otra línea `downloading`. Mapbox avisa que terminaron las teselas, y el estilo todavía puede fallar.

Al reabrir la app sale una vez `downloading { …, resumed: true }` y después `pack gone over`: le pide a Mapbox que repase el paquete, por si el estilo quedó a medias. Las teselas no se vuelven a bajar: `downloaded_mb` tiene que ser 0. Lo repite cada vez más espaciado, hasta una vez por día, y deja de hacerlo cuando el estilo queda comprobado (final del paso 3).

## 3. Sirve sin señal, donde la caché nunca estuvo

1. Con `pack ready` a la vista, corta la señal.
2. Cierra la app y vuelve a abrirla, para no mirar lo que ya estaba dibujado:
   ```bash
   adb shell am force-stop app.tricigo.client
   ```
3. Ve a **Marianao**. **Tienen que verse las calles con sus nombres.** Las sirve el paquete: por ahí el mapa nunca pasó.
4. Ve a **Santiago**. **No puede haber calles.** Si se ven, la señal no está cortada y la prueba no vale.

Entre Marianao y Santiago, por ejemplo en Matanzas, es normal ver la costa y las carreteras grandes, borrosas: el bloque de zoom 6 a 10 cubre cientos de kilómetros. En zoom 17 y 18 las calles se ven algo borrosas en todos lados, porque el paquete llega a 16.

**Sin ninguna red.** Con el paquete listo, reabre la app en modo avión, en un build que tenga el JavaScript adentro. Al dibujarse el mapa sale `a map without signal { theme: 'light', style: 'drawn' }`, y desde entonces `packs on this phone` dice `styles_drawn: 'light'`. Con `iptables` esa línea no puede salir: el teléfono sigue teniendo red.

Esa línea es la única prueba de que el estilo está en el teléfono, porque Mapbox no avisa cuando termina de bajarlo. Hasta que sale, no se borra ningún paquete bueno. Depende de que el `RideMapView` de esa app use `useDrawableMapTheme`.

## 4. Cambio de tema

**Con señal.** Con el paquete claro listo:

```bash
adb shell cmd uimode night yes
```

Sin moverte, en menos de 45 segundos sale `downloading { theme: 'dark', … }` y después `pack ready { theme: 'dark', … }`. Espera tres minutos y reabre la app: `packs on this phone { complete: 2, half: 0, tile_packs: 7 }`. Siguen siendo 7 porque los dos temas usan las mismas teselas. **Anota el `downloaded_mb` del segundo: si no es casi 0, esa suposición es falsa** y cambia la decisión de tener los dos.

**Sin señal y sin ese paquete.** Desde cero, baja solo el claro, corta la señal y pon el teléfono en oscuro. **El mapa se queda en claro, no en blanco.** Al devolver la señal pasa a oscuro y baja su paquete.

**Sin señal y con un estilo que no llegó.** Si el mapa no recibe su estilo en 15 segundos, pasa al otro tema y sale `a map without signal { …, style: 'missing' }`. No hay forma sencilla de provocarlo. Si aparece, al volver la señal ese paquete se termina solo.

**La señal va y viene.** Con el paquete claro listo, pasa a oscuro con señal y, apenas se dibuje el mapa oscuro, corta y devuelve la señal tres veces: el mapa no puede cambiar de color.

Esta parte depende de que el `RideMapView` de esa app use `useDrawableMapTheme`.

## 5. Un paquete a medias

Desde cero, con señal. Apenas salga `downloading`, mata la app:

```bash
adb shell am force-stop app.tricigo.client
```

Vuelve a abrirla. Tiene que decir `packs on this phone { complete: 0, half: 1, … }` (si dice `half: 0`, la mataste antes de que guardara algo: repite), después `downloading { …, resumed: true, … }` y `pack ready { …, resumed: true }` con un `downloaded_mb` menor que el del paso 2. Antes, un paquete así contaba como bueno para siempre.

## 6. Se cae la señal en medio

Desde cero. Apenas salga `downloading`, corta la señal y no te muevas:

```
[OfflineMap] pack failed { theme: 'light', percent: …, downloaded_mb: …, reason: 'incomplete', attempt: 1, retry_in_s: 25 }
[OfflineMap] that failure was the signal { reason: 'network', attempt: 1 }
```

Mapbox no dice por qué le faltó una parte, así que el motivo lo da el teléfono. Con `iptables` el teléfono cree que hay señal hasta que pregunta: la segunda línea sale unos segundos después de la primera, 15 como mucho. En modo avión ya lo sabe, y la primera línea dice `reason: 'network'` sola. También puede decirlo de entrada si cortaste antes de que bajara el estilo. **Si la segunda no sale en un minuto, la prueba falla.**

Sin señal no intenta nada. **Al devolverla, sigue solo en segundos** (5 a 10 con `iptables`, que es cada cuánto pregunta): `downloading { …, resumed: true }` y `pack ready`. Mientras la app se crea con señal, los intentos se espacian: 25, 50, 100 segundos, hasta 30 minutos. Si avanzó algo entre uno y otro, vuelve a 25. Si la señal se cae y vuelve sin parar, reintenta enseguida tres veces; después espera lo mismo que con cualquier otro fallo.

Si no sale ningún error, Mapbox se quedó esperando la señal. También vale: al volver, sigue y termina. El tiempo sin señal o con la app cerrada no cuenta como fallo: déjala media hora sin señal y no puede salir ningún `stalled`.

En el emulador, con el corte completo (TCP y UDP 443, y el proxy cortado), esto fue lo que pasó las dos veces del 24/12: cortando a los 3 s y a los 20 s de `downloading`, 4 y 6 minutos sin señal sin ninguna línea, y al devolverla `pack ready { mb: 22.4, downloaded_mb: 22.4, resumed: false }` unos 3 minutos después, con la misma carga. Las dos líneas de arriba salen cuando Mapbox sí da la carga por terminada a medias.

## 7. El teléfono lleno

Para Mapbox el teléfono está lleno cuando quedan menos de 12 MB libres. Entonces corta la descarga y dice «Load was canceled», las mismas palabras de una descarga cancelada: la app lo lee como falta de espacio. Se leyó en el código de Mapbox (23/12/2026) y todavía no se ha probado en un emulador ni en un teléfono.

Solo en el emulador. Mira cuánto queda y llénalo casi todo (cambia `3G` por el espacio libre menos unos 5 MB):

```bash
adb shell df -h /data
```

```bash
adb shell fallocate -l 3G /data/local/tmp/lleno
```

Desde cero, con señal:

```
[OfflineMap] pack failed { …, reason: 'no-space', attempt: 1, retry_in_s: 1800 }
```

Sale en segundos. Si a los 20 minutos sale `reason: 'stalled'`, la app no reconoció el teléfono lleno. Si `reason` es `'other'`, copia la línea `the SDK said { message: … }` (solo en desarrollo) y suma esas palabras a `offlineFailureReason`. Si ya había un paquete de la zona, tiene que seguir ahí.

Reabre la app dos veces: **no puede intentarlo de nuevo.** Con el teléfono lleno espera 30 minutos, después una hora, y así hasta seis, aunque se abra la app muchas veces.

Libera el espacio y adelanta una hora el reloj del emulador, que vale como esperarla. Baja y termina:

```bash
adb shell rm /data/local/tmp/lleno
```

```bash
adb shell 'date @$(($(date +%s)+3600))'
```

Después, deja la hora como estaba (lo mismo con `-3600`). Si repites este paso, la espera anterior sigue contando aunque empieces de cero: vuelve a adelantar el reloj.

## 8. Lo que ya tenía la gente

Instala o carga primero la versión anterior, deja que baje su paquete (`cell_192_-687`, sin el tema en el nombre) y después pasa a esta.

- **Pasajero en claro:** `packs on this phone { complete: 1, … }` y el repaso, con `downloaded_mb: 0`. No vuelve a bajar las teselas.
- **Conductor con el mapa de antes:** lo mismo. Su paquete es `navigation-night-v1`, que es lo que ese mapa dibuja.
- **Conductor con el mapa nuevo:** baja el del tema que se ve y el viejo **se queda**. Sale `pack deleted { theme: 'navigation-night-v1', why: 'replaced' }` recién después de `a map without signal { …, style: 'drawn' }` (final del paso 3). Si el borrado sale antes de esa línea, es un fallo.
- **Cerrar la sesión y entrar con otra cuenta:** no borra ni baja nada. Los paquetes son del teléfono: no guardan datos de la persona, y volver a bajarlos cuesta dinero.

## 9. Medir el espacio con un estilo y con dos

```bash
adb shell du -sh /data/data/app.tricigo.client/files/.mapbox
```

1. Desde cero, en claro, espera `pack ready`. Mide la carpeta (**A**).
2. Pon el teléfono en oscuro, espera el segundo `pack ready`. Mide otra vez (**B**).
3. Ve a Miramar y espera otro `pack ready` (15 minutos, o el reloj del paso 1). Mide (**C**).
   En el conductor, mide también con el paquete de antes y el nuevo a la vez: es el espacio de más que ocupa hasta que un mapa se dibuje sin red.
4. Repite 1 y 2 empezando en oscuro: el orden no debería importar.

| | Carpeta | `mb` | `downloaded_mb` | `seconds` |
|---|---|---|---|---|
| A · un estilo, una zona | | | | |
| B · dos estilos, una zona | | | | |
| C · dos zonas | | | | |

- `mb` es lo que ocupan las teselas del paquete y `downloaded_mb`, lo que vino de la red en esa descarga. Ninguno cuenta el estilo (letras e íconos): para eso está la carpeta, que además incluye la caché del mapa que miraste.
- **B menos A** es lo que cuesta tener los dos temas.
- Cada descarga manda los mismos números a PostHog (`offline_map_ready` y `offline_map_failed`), sin la zona.

## 10. En iPhone

Las líneas son las mismas (Xcode o Consola). En el simulador, la posición se cambia con `xcrun simctl location booted set 23.1357,-82.3666`, el tema con `xcrun simctl ui booted appearance dark` y la señal se corta apagando el Wi-Fi de la Mac. La carpeta:

```bash
du -sh "$(xcrun simctl get_app_container booted app.tricigo.client data)/Library/Application Support/.mapbox"
```

En iPhone el estilo baja aparte y puede fallar después de `pack ready`: sale `the style of a pack failed` y se vuelve a intentar solo. Corta la señal justo al ver `pack ready` para comprobarlo.

En un build de tienda, la consola no puede mostrar ninguna línea con `cell_`: la librería escribe ahí el nombre del paquete, que es la zona, y la app lo calla.

## Qué significa cada línea

| Línea | Qué pasó | Qué hacer |
|---|---|---|
| Ninguna con `[OfflineMap]` en un minuto | La app no monta el hook, o es la versión web | Revisar `app/_layout.tsx` |
| `waiting { why }` (solo en desarrollo) | `no-position`: falta la ubicación. `no-style`: el conductor no tiene ningún mapa abierto. `offline`: la app se cree sin señal. `just-arrived`: la persona lleva menos de 15 minutos en esta zona | Lo que diga |
| `no streets in this area, nothing to download` | El servidor no tiene calles en esa zona | Probar en el Capitolio |
| `could not ask for the streets of this area` | Falló `get_offline_region_for_point` | Mirar la API. Se reintenta solo |
| `pack failed { reason }` | `network`, `no-space`, `limit` (límite de Mapbox), `stalled` (20 minutos sin avanzar, con señal y la app abierta), `incomplete` (a Mapbox le faltó bajar una parte y no dijo por qué) u `other` | En `incomplete`, si después no sale `that failure was the signal`, mirar en el registro de Android las líneas de Mapbox de ese momento. En `other`, leer `the SDK said` en desarrollo. Salvo `network`, la espera llega a seis horas y sigue al reabrir la app |
| `that failure was the signal` | El teléfono se dio cuenta de que no había señal después del fallo | Normal. Al volver la señal se reintenta solo |
| `pack gone over` | Mapbox repasó un paquete que ya estaba, por si su estilo quedó a medias | Normal. `downloaded_mb` tiene que ser 0 |
| `a map without signal { style }` | `drawn`: un mapa dibujó ese tema sin ninguna red, así que su estilo está en el teléfono. `missing`: lo pidió sin señal y no llegó en 15 segundos | Con `missing`, el mapa usa el otro tema y el paquete se termina con la próxima señal |
| `pack deleted { why }` | `replaced`: ya estaba el que lo reemplaza, y un mapa lo dibujó sin red. `over-budget`: zona vieja, para hacer lugar. `broken`: dos intentos de terminarlo no avanzaron. Pasa una vez por sesión y zona, como mucho | Normal |
| `the phone did not delete a pack` | Android contestó bien y no borró | Se vuelve a pedir al reabrir la app |
| `Unable to set pack observer` | Ruido de la librería al retomar un paquete en Android | Nada |

## Cuánto baja cada paquete

Mapbox no baja teselas sueltas, sino bloques enteros: uno por cada tesela de zoom 6 (con los zooms 6 a 10), de zoom 11 (11 a 14) y de zoom 12 (15 y 16). Lo que comparten dos zonas baja una sola vez. Su límite son 750 bloques distintos por teléfono. El nuestro es 220 (`OFFLINE_TILE_PACK_BUDGET`): La Habana y sus alrededores son 81.

La zona del Capitolio:

| Zoom | 10 | 11 | 12 | 13 | 14 | 15 | 16 | Total |
|---|---|---|---|---|---|---|---|---|
| Teselas de la zona | 1 | 2 | 4 | 9 | 36 | 144 | 552 | 748 |

| Bloques | Cuántos | Teselas que traen | Estimación |
|---|---|---|---|
| Zoom 6 a 10 | 1 | 341 | 3 a 6 MB. Casi todo es del sur de Florida, que cae en el mismo bloque |
| Zoom 11 a 14 | 2 | 170 | 0,7 a 2,5 MB |
| Zoom 15 y 16 | 4 | 1.280 | 1,7 a 6 MB |
| Estilo (letras e íconos) | | | 2 a 3 MB |
| **Primer paquete** | **7** | **1.791** | **7 a 18 MB** |

| Después | Bloques nuevos | Estimación |
|---|---|---|
| La zona de al lado | 4 a 6 | 1,5 a 8,5 MB |
| El otro tema en la misma zona | 0 | Menos de 1 MB, si comparten teselas como creemos |
| Subir `OFFLINE_MAP_REVISION` | Los que falten | El estilo y lo nuevo. Lo que ya está no se vuelve a bajar |
| Ir de La Habana a Santiago con la app abierta | 0 en el camino | Nada. Se baja solo donde la persona se queda 15 minutos. Antes eran 293 bloques en 83 zonas, de 40 a 140 MB |

En todo el país, la mitad de las zonas necesita 5 bloques o menos, y la que más, 14.

**Esto es una estimación.** Las cuentas de teselas y de bloques son exactas. De los tamaños solo se midieron dos, en agosto y en La Habana: 1,3 KB por tesela en zoom 16 y 6 KB en zoom 12. Mapbox publica unos 74 MB para Chicago y 136 MB para Berlín en 15 km de radio; con esa densidad de dibujo, el primer paquete de La Habana pesaría de 35 a 60 MB. El paso 9 dice cuál es.

Baja con cualquier red, con Wi-Fi o con datos móviles, hasta que se mida el peso (decisión de Eduardo, 2026-12-23). Una zona nueva, a los 15 minutos de estar en ella (`STAY_BEFORE_DOWNLOAD_MS`).

**Cómo se mide el peso real del primer mapa:**

- **En un teléfono:** el paso 9. La fila A, desde cero, dice lo que ocupa. `downloaded_mb` dice lo que vino de la red, sin el estilo.
- **En la gente:** en PostHog, el primer `offline_map_ready` de cada persona, con la mediana y el percentil 90 de `downloaded_mb`, separado por app. Los siguientes no valen: comparten bloques con el primero.

Fuentes: [conceptos en Android](https://docs.mapbox.com/android/maps/guides/offline/concepts/), [conceptos en iOS](https://docs.mapbox.com/ios/maps/guides/offline/concepts/), [tamaños que publica Mapbox](https://docs.mapbox.com/android/navigation/guides/advanced/offline/).
