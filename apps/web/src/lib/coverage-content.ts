// Unique, reviewed SEO copy per Cuban province. Keyed by province value
// (CUBA_PROVINCES key in @tricigo/utils). Generated from a write -> verify ->
// dedup-critic -> rewrite agent workflow, then committed as static data.
// Each block is genuinely specific to its province (its own municipalities,
// geography); Spanish, neutral Cuban tone, no fabricated statistics.

import type { ProvinceContent } from './coverage';

export const PROVINCE_CONTENT: Record<string, ProvinceContent> = {
  pinar_del_rio: {
    metaDescription: "Pide tu transporte en Pinar del Río con TriciGo: triciclo, moto, auto o mensajería bajo demanda. Precio claro antes de confirmar y viaje seguido en tiempo real.",
    intro: "Pinar del Río es la provincia más occidental de Cuba, de Viñales y sus mogotes a los campos de tabaco de San Juan y Martínez. En la ciudad cabecera o en esos municipios pides tu viaje desde la app y conoces el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Pinar del Río?", a: "Abre la app de TriciGo, indica tu punto de recogida y destino dentro de Pinar del Río, y elige triciclo como tipo de vehículo. Verás el precio estimado antes de confirmar y podrás seguir el viaje en tiempo real. La disponibilidad depende de tu zona: consúltala en la app." },
      { q: "¿En qué municipios de Pinar del Río está TriciGo?", a: "TriciGo se despliega por zonas e incluye localidades como Pinar del Río, Viñales, Consolación del Sur, San Luis, San Juan y Martínez, La Palma, Los Palacios, Minas de Matahambre, Guane, Mantua y Sandino. La cobertura crece progresivamente; revisa en la app la disponibilidad actual en tu municipio." },
      { q: "¿Cuánto cuesta un viaje en Pinar del Río?", a: "El precio depende del tipo de vehículo (triciclo, moto o auto), la distancia y el tiempo del trayecto. Con TriciGo ves el estimado en CUP antes de confirmar, sin sorpresas. Puedes pagar en efectivo o con créditos TriciCoin desde la propia app." },
    ],
  },
  artemisa: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Artemisa con TriciGo. Transporte bajo demanda con precio claro y conductores verificados. Consulta la disponibilidad.",
    intro: "La provincia de Artemisa va de la costa norte de Bahía Honda y Mariel a las llanuras del sur de Güira de Melena y Alquízar, con la ciudad de Artemisa y San Antonio de los Baños en el medio. Desde tu teléfono pides un triciclo, una moto, un auto o un envío y ves el estimado antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Artemisa?", a: "Abre la app de TriciGo, indica tu punto de recogida y tu destino dentro de Artemisa, y elige triciclo como tipo de vehículo. Verás el precio estimado antes de confirmar; al aceptar, podrás seguir al conductor en el mapa en tiempo real hasta que llegue." },
      { q: "¿En qué municipios de Artemisa está disponible TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia, que incluye municipios como Artemisa, Mariel, Bauta, San Antonio de los Baños, Güira de Melena, Guanajay y San Cristóbal, entre otros. La cobertura crece a medida que llega a tu zona; consulta la disponibilidad real abriendo la app en tu ubicación." },
      { q: "¿Cómo se paga un viaje en Artemisa y en qué moneda?", a: "Puedes pagar en efectivo en pesos cubanos (CUP) o con créditos TriciCoin desde la app. El precio estimado se muestra antes de confirmar el viaje, para que sepas cuánto pagarás sin sorpresas al llegar." },
    ],
  },
  la_habana: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en La Habana con TriciGo. Precio claro antes de confirmar, seguimiento en vivo y conductores verificados. Paga en CUP.",
    intro: "TriciGo conecta a quienes se mueven por La Habana con conductores verificados de triciclo, moto y auto. Pide tu viaje desde la app, conoce el precio antes de confirmar y sigue tu recorrido en tiempo real.",
    faqs: [
      { q: "¿Cómo pido un triciclo en La Habana?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro de La Habana, y elige el triciclo como tipo de vehículo. Verás el precio estimado antes de confirmar. Una vez aceptado, sigues al conductor en el mapa en tiempo real hasta que llega por ti." },
      { q: "¿En qué municipios de La Habana está disponible TriciGo?", a: "TriciGo se despliega por zonas en la provincia, con presencia en municipios como Habana Vieja, Centro Habana, Plaza de la Revolución, Playa, Diez de Octubre y otros. La cobertura crece a medida que TriciGo llega a más áreas. Consulta la disponibilidad en la app según tu ubicación." },
      { q: "¿Cuánto cuesta un viaje en La Habana?", a: "El precio depende de la hora, la distancia, la duración y el tipo de vehículo (triciclo, moto o auto). Siempre ves el estimado en CUP antes de confirmar. Puedes pagar en efectivo o con créditos TriciCoin desde la misma app." },
    ],
  },
  mayabeque: {
    metaDescription: "Pide transporte en Mayabeque con TriciGo: triciclo, moto, auto o mensajería en San José de las Lajas, Güines, Batabanó y más. Precio claro antes de confirmar.",
    intro: "TriciGo conecta a Mayabeque con transporte bajo demanda: desde San José de las Lajas, la cabecera provincial, hasta los pueblos agrícolas del valle y la costa sur. Pides, ves el precio y sigues tu viaje en tiempo real.",
    faqs: [
      { q: "¿Cómo pido un triciclo o un auto en Mayabeque?", a: "Descarga la app de TriciGo, indica tu punto de recogida y tu destino dentro de Mayabeque, y elige entre triciclo, moto, auto o mensajería. Verás el precio estimado antes de confirmar y podrás seguir el viaje en tiempo real con conductores verificados." },
      { q: "¿En qué municipios de Mayabeque está disponible TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia, incluyendo áreas como San José de las Lajas, Güines, Batabanó, Bejucal y Quivicán. La cobertura crece a medida que TriciGo llega a tu zona; consulta la disponibilidad actual directamente en la app." },
      { q: "¿Cuánto cuesta un viaje en Mayabeque y cómo se paga?", a: "El precio se calcula según la distancia y el tipo de vehículo, y siempre lo ves estimado en CUP antes de confirmar el viaje. Puedes pagar en efectivo o con créditos TriciCoin desde la propia app, sin sorpresas al finalizar." },
    ],
  },
  matanzas: {
    metaDescription: "Pide transporte en Matanzas con TriciGo: triciclo, moto, auto o mensajería. Viajes con precio claro y seguimiento en tiempo real a medida que llegamos a tu zona.",
    intro: "TriciGo conecta a Matanzas con viajes a pedido en triciclo, moto, auto y mensajería. Desde la ciudad de Matanzas hasta Cárdenas, Jovellanos o Colón, pides desde la app y ves el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo o un viaje en Matanzas?", a: "Descarga la app de TriciGo, indica tu punto de recogida y tu destino dentro de Matanzas, y elige el tipo de servicio: triciclo, moto, auto o mensajería. Verás el precio estimado antes de confirmar y, una vez aceptado, podrás seguir al conductor en tiempo real." },
      { q: "¿En qué municipios de Matanzas está disponible TriciGo?", a: "TriciGo se despliega por zonas, comenzando por las áreas de mayor demanda como la ciudad de Matanzas, Cárdenas, Colón y Jovellanos. La cobertura crece a medida que TriciGo llega a tu zona, así que lo más fiable es abrir la app y consultar la disponibilidad de conductores en tu municipio." },
      { q: "¿Cuánto cuesta un viaje en Matanzas y cómo se paga?", a: "El precio depende de la distancia, el tipo de vehículo y la ruta dentro de la provincia. Siempre ves el estimado en CUP antes de confirmar, sin sorpresas. Puedes pagar en efectivo al conductor o con créditos TriciCoin desde tu billetera en la app." },
    ],
  },
  villa_clara: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Villa Clara con TriciGo. Transporte bajo demanda en Santa Clara, Sagua la Grande, Remedios y más. Paga en CUP.",
    intro: "TriciGo acerca el transporte bajo demanda a Villa Clara, provincia del centro de Cuba con cabecera en Santa Clara. Pide tu viaje desde la app y muévete por la ciudad o entre municipios con tarifa clara antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Villa Clara?", a: "Abre la app de TriciGo, indica tu punto de recogida y destino dentro de Villa Clara, por ejemplo en Santa Clara, Sagua la Grande o Remedios, y elige triciclo como tipo de servicio. Verás el precio estimado en CUP antes de confirmar y podrás seguir al conductor en tiempo real." },
      { q: "¿Cuánto cuesta un viaje en Villa Clara?", a: "El precio depende de la distancia, el tiempo y el servicio que elijas (triciclo, moto o auto). TriciGo te muestra siempre el estimado en CUP antes de que confirmes, sin sorpresas. Puedes pagar en efectivo o con créditos TriciCoin desde la app." },
      { q: "¿En qué municipios de Villa Clara está TriciGo?", a: "TriciGo se despliega por zonas y va ampliando su cobertura en la provincia, desde Santa Clara hacia municipios como Placetas, Caibarién, Camajuaní, Manicaragua o Santo Domingo. La mejor forma de saber si ya hay servicio en tu zona es consultar la disponibilidad directamente en la app." },
    ],
  },
  cienfuegos: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Cienfuegos con TriciGo. Transporte bajo demanda con precio claro y conductores verificados. Consulta tu zona.",
    intro: "TriciGo conecta a quienes viven y se mueven en Cienfuegos con triciclos, motos, autos y mensajería a pedido. Desde la ciudad de Cienfuegos hasta Cumanayagua o Aguada de Pasajeros, pide tu viaje desde la app y conoce el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Cienfuegos?", a: "Abre la app de TriciGo, escribe tu punto de recogida y destino dentro de Cienfuegos, elige triciclo como tipo de vehículo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue." },
      { q: "¿En qué municipios de Cienfuegos está TriciGo?", a: "TriciGo se despliega por zonas, comenzando por la ciudad de Cienfuegos y extendiéndose gradualmente hacia municipios como Palmira, Cruces, Cumanayagua, Lajas, Rodas, Abreus y Aguada de Pasajeros. La mejor forma de saber si ya hay conductores cerca de ti es consultar la disponibilidad directamente en la app." },
      { q: "¿Cuánto cuesta un viaje en Cienfuegos?", a: "El precio depende de la distancia, el tiempo y el tipo de vehículo que elijas (triciclo, moto o auto). TriciGo te muestra el estimado en CUP antes de que confirmes, sin sorpresas. Puedes pagar en efectivo o con créditos TriciCoin desde la app." },
    ],
  },
  sancti_spiritus: {
    metaDescription: "Pide triciclo, moto, auto o mensajería con TriciGo en Sancti Spíritus. Transporte bajo demanda en Trinidad, Cabaiguán, Yaguajay y más. Precio claro y viaje en vivo.",
    intro: "TriciGo acerca el transporte bajo demanda al centro de Cuba: desde la ciudad de Sancti Spíritus, junto al río Yayabo, hasta Trinidad, Cabaiguán y Yaguajay, pides tu viaje desde el celular y ves el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Sancti Spíritus?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro de Sancti Spíritus, elige triciclo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue." },
      { q: "¿En qué municipios de Sancti Spíritus está TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia, que incluye Sancti Spíritus, Trinidad, Cabaiguán, Yaguajay, Jatibonico, Taguasco, Fomento y La Sierpe. La cobertura crece a medida que llega a cada localidad, así que lo más seguro es consultar la disponibilidad actual en la app." },
      { q: "¿Cómo se paga un viaje en Sancti Spíritus?", a: "Puedes pagar en efectivo en pesos cubanos (CUP) o con créditos TriciCoin dentro de la app. El precio estimado aparece antes de confirmar, sin sorpresas, y cada viaje cuenta con botón SOS y conductores verificados." },
    ],
  },
  ciego_de_avila: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Ciego de Ávila con TriciGo. Transporte bajo demanda en Morón, Chambas y más, con precio claro y pago en CUP.",
    intro: "TriciGo conecta a quienes viven y trabajan en Ciego de Ávila con triciclos, motos y autos a pedido. Desde la cabecera provincial hasta Morón, pides tu viaje en minutos y ves el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Ciego de Ávila?", a: "Abre la app de TriciGo, escribe tu punto de recogida y destino dentro de Ciego de Ávila, elige triciclo como tipo de vehículo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir el viaje en tiempo real. Si hay conductores disponibles en tu zona, la solicitud se asigna en minutos." },
      { q: "¿En qué municipios de Ciego de Ávila está TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia, comenzando por la ciudad de Ciego de Ávila y extendiéndose hacia municipios como Morón, Chambas, Majagua o Primero de Enero. La cobertura crece a medida que llegan más conductores. Lo más confiable es abrir la app y consultar la disponibilidad real cerca de tu ubicación." },
      { q: "¿Cuánto cuesta un viaje en Ciego de Ávila?", a: "El precio depende de la distancia, el tipo de vehículo (triciclo, moto o auto) y la ruta dentro de la provincia. Con TriciGo siempre ves el estimado en CUP antes de confirmar, sin sorpresas ni regateos. Puedes pagar en efectivo o con créditos TriciCoin desde la misma app." },
    ],
  },
  camaguey: {
    metaDescription: "Pide transporte en Camagüey con TriciGo: triciclo, moto, auto o mensajería bajo demanda. Precio claro antes de confirmar y seguimiento del viaje en la app.",
    intro: "Camagüey es la provincia más extensa de Cuba, con municipios lejanos entre sí como Florida, Guáimaro, Nuevitas y Santa Cruz del Sur. De la ciudad de los tinajones a esas localidades, pides un triciclo, una moto, un auto o un envío con TriciGo y conoces el estimado antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Camagüey?", a: "Abre la app de TriciGo, marca tu punto de recogida y tu destino dentro de Camagüey, elige triciclo (o moto, auto o mensajería) y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue." },
      { q: "¿En qué municipios de Camagüey está disponible TriciGo?", a: "TriciGo se despliega por zonas, comenzando por la ciudad de Camagüey y ampliándose de forma progresiva hacia municipios como Florida, Vertientes, Nuevitas, Guáimaro o Santa Cruz del Sur. La mejor forma de saber si ya cubre tu zona es consultar la disponibilidad directamente en la app." },
      { q: "¿Cuánto cuesta un viaje en Camagüey y cómo se paga?", a: "El precio depende de la distancia, el tipo de vehículo y el recorrido. La app te muestra un estimado en CUP antes de confirmar, sin sorpresas ni regateos. Puedes pagar en efectivo o con créditos TriciCoin dentro de la aplicación." },
    ],
  },
  las_tunas: {
    metaDescription: "Pide transporte en Las Tunas con TriciGo: triciclo, moto, auto o mensajería en la ciudad, Puerto Padre o Amancio. Precio claro antes de confirmar y seguimiento en vivo.",
    intro: "En la provincia de Las Tunas los viajes unen Puerto Padre y Manatí, sobre la costa norte, con Amancio, Jobabo y Colombia, los pueblos de los antiguos centrales azucareros del sur. Con TriciGo pides un triciclo, una moto, un auto o un envío entre esos municipios y ves el estimado en CUP antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo o una moto en la ciudad de Las Tunas?", a: "Abre la app de TriciGo, fija tu punto de recogida y tu destino dentro de la provincia (por ejemplo, en el centro de la ciudad de Las Tunas o hacia Puerto Padre), elige triciclo o moto y confirma. Verás el precio estimado en CUP antes de aceptar y, una vez asignado un conductor verificado, podrás seguir su llegada en tiempo real." },
      { q: "¿Sirve TriciGo para ir de Amancio o Jobabo hasta la ciudad de Las Tunas?", a: "Para distancias entre municipios del sur, como Amancio, Colombia o Jobabo, y la cabecera provincial, el auto es la opción más cómoda, ya que cubre kilómetros que el triciclo no alcanza. La cobertura entre poblados depende de los conductores activos en cada zona; abre la app para ver qué viajes están disponibles en ese momento y su precio antes de confirmar." },
      { q: "¿En qué municipios de Las Tunas está disponible TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia: la ciudad de Las Tunas, los costeros del norte Puerto Padre y Manatí, y los municipios del sur y la zona cañera como Jesús Menéndez, Majibacoa, Jobabo, Colombia y Amancio. La cobertura crece a medida que se suman conductores en cada área; consulta la disponibilidad actual directamente en la app." },
    ],
  },
  holguin: {
    metaDescription: "Pide transporte en Holguín con TriciGo: triciclo, moto, auto o mensajería en la ciudad de los parques, Gibara, Banes, Moa, Mayarí y más. Mira el precio antes de viajar.",
    intro: "TriciGo lleva el transporte bajo demanda a Holguín, en el nororiente de Cuba: de la ciudad de los parques, al pie de la Loma de la Cruz, a la costa de Gibara y Banes y a la sierra minera de Moa. Pides un triciclo, una moto, un auto o mensajería desde el celular y ves el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en la ciudad de Holguín?", a: "Abre la app de TriciGo, marca tu recogida y destino dentro de Holguín (por ejemplo del Parque Calixto García a un reparto cercano), elige triciclo y confirma. Verás el precio estimado antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue." },
      { q: "¿En qué municipios de Holguín funciona TriciGo?", a: "TriciGo se despliega por zonas e incluye la ciudad de Holguín y municipios como Gibara, Banes, Rafael Freyre, Mayarí, Moa, Antilla, Báguanos, Cacocum, Calixto García, Cueto, Urbano Noris, Frank País y Sagua de Tánamo. La cobertura se amplía a medida que llegamos a cada zona; consulta la disponibilidad actual en la app." },
      { q: "¿Sirve TriciGo para ir de Holguín a la costa o a Moa?", a: "Puedes pedir un auto o una moto para trayectos más largos, como salir hacia Gibara o Banes en la costa norte o hacia la zona de Moa y Mayarí en el oriente. Verás el estimado del viaje antes de confirmar, según la disponibilidad de conductores en cada zona." },
    ],
  },
  granma: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Granma con TriciGo. Transporte bajo demanda en Bayamo, Manzanillo y más, con precio claro y pago en CUP.",
    intro: "En Granma, entre Bayamo, la ciudad del himno, y Manzanillo, junto al golfo de Guacanayabo, TriciGo te deja pedir un triciclo, una moto, un auto o un envío y ver el estimado antes de salir.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Granma?", a: "Abre la app de TriciGo, indica tu punto de recogida y tu destino dentro de Granma, por ejemplo en Bayamo o Manzanillo, y elige triciclo. Verás el precio estimado en CUP antes de confirmar; luego sigues al conductor en tiempo real hasta que llegue. La disponibilidad depende de tu zona, así que consúltala directamente en la app." },
      { q: "¿En qué municipios de Granma está TriciGo?", a: "TriciGo se despliega por zonas dentro de Granma, empezando por las áreas de mayor movimiento como Bayamo y Manzanillo y ampliándose hacia municipios como Jiguaní, Yara, Niquero o Guisa. La forma más segura de saber si ya operamos en tu municipio es abrir la app y consultar la disponibilidad en tu ubicación." },
      { q: "¿Cómo pago mi viaje en Granma?", a: "Puedes pagar en efectivo en CUP o con créditos TriciCoin desde tu billetera en la app. En ambos casos ves el estimado antes de confirmar, así sabes cuánto costará el trayecto. Para mensajería, moto o auto el precio también se muestra por adelantado según el tipo de servicio y la distancia." },
    ],
  },
  santiago_de_cuba: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Santiago de Cuba con TriciGo. Transporte bajo demanda, precio claro antes de confirmar y conductores verificados.",
    intro: "TriciGo acerca el transporte bajo demanda a Santiago de Cuba: desde la ciudad cabecera hasta Palma Soriano, Contramaestre o San Luis, pides tu viaje y ves el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Santiago de Cuba?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro de Santiago de Cuba y elige la opción de triciclo. Verás el precio estimado antes de confirmar y, una vez aceptado el viaje, podrás seguir al conductor en tiempo real. La disponibilidad depende de tu zona, así que consulta en la app qué servicios están activos cerca de ti." },
      { q: "¿En qué municipios de Santiago de Cuba está TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia, que incluye municipios como Santiago de Cuba, Palma Soriano, Contramaestre, San Luis, Songo-La Maya, Mella, Segundo Frente, Tercer Frente y Guamá. La cobertura crece a medida que TriciGo llega a cada área, por lo que la mejor forma de saber si ya operamos en tu municipio es consultar la disponibilidad directamente en la app." },
      { q: "¿Cuánto cuesta un viaje en Santiago de Cuba?", a: "El precio depende de la distancia, el tipo de vehículo (triciclo, moto o auto) y las condiciones del momento. Con TriciGo siempre ves el costo estimado en pesos cubanos (CUP) antes de confirmar, sin sorpresas al final. Puedes pagar en efectivo o con créditos TriciCoin, según lo que prefieras para cada trayecto." },
    ],
  },
  guantanamo: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Guantánamo con TriciGo. Transporte bajo demanda en la ciudad, Baracoa, Caimanera, Maisí e Imías, con precio claro en CUP.",
    intro: "TriciGo lleva el transporte bajo demanda al extremo oriental de Cuba: la provincia de Guantánamo. Desde la ciudad cabecera hasta Baracoa y Maisí, pides un triciclo, una moto, un auto o un servicio de mensajería y conoces el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en la ciudad de Guantánamo?", a: "Abre la app de TriciGo, indica tu punto de recogida y tu destino dentro de la ciudad de Guantánamo, selecciona el triciclo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue." },
      { q: "¿En qué municipios de Guantánamo está disponible TriciGo?", a: "TriciGo se despliega por zonas dentro de la provincia, comenzando por las áreas de mayor demanda como la ciudad de Guantánamo y Caimanera. La cobertura avanza progresivamente hacia municipios como Baracoa, San Antonio del Sur, Imías, Yateras o El Salvador. Consulta la disponibilidad real de tu zona directamente en la app." },
      { q: "¿Sirve TriciGo para llegar a Baracoa o Maisí?", a: "Baracoa y Maisí están separados de la cabecera por la cordillera y carreteras de montaña como La Farola, así que las distancias son largas. TriciGo funciona por zonas: puedes usarlo para tus trayectos dentro de cada localidad donde haya servicio, y siempre ves el estimado en CUP antes de confirmar. Revisa en la app la cobertura disponible en cada municipio." },
    ],
  },
  isla_de_la_juventud: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Isla de la Juventud con TriciGo. Transporte bajo demanda en Nueva Gerona y Santa Fe, precio claro en CUP o TriciCoin.",
    intro: "TriciGo acerca el transporte bajo demanda a Isla de la Juventud, el municipio especial situado al sur de la isla principal de Cuba: desde Nueva Gerona, a orillas del río Las Casas, pides un triciclo, una moto o un auto y conoces el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Nueva Gerona o el resto de la Isla?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro del municipio especial, elige triciclo y verás el precio estimado en CUP antes de confirmar. Al aceptar, te asignamos un conductor verificado y puedes seguir el viaje en tiempo real. El servicio se activa por zonas, comenzando por las de mayor demanda en torno a Nueva Gerona, así que la app te mostrará si el triciclo está disponible cerca de ti en ese momento." },
      { q: "¿En qué zonas de Isla de la Juventud está TriciGo?", a: "Isla de la Juventud es un municipio especial único, sin subdivisiones: Nueva Gerona es la cabecera y existen núcleos como Santa Fe, La Fe y La Demajagua. TriciGo se despliega de forma gradual, empezando por el entorno de Nueva Gerona. Para saber con certeza si ya cubrimos tu barrio o asentamiento, consulta la disponibilidad en la app, que se actualiza a medida que TriciGo llega a tu zona." },
      { q: "¿Cuánto cuesta un viaje en la Isla?", a: "El precio depende de la distancia, el tipo de vehículo que elijas (triciclo, moto o auto) y la ruta. Con TriciGo siempre ves el estimado en CUP antes de confirmar, sin sorpresas ni regateo. Puedes pagar en efectivo o con créditos TriciCoin desde la app. El estimado se calcula al momento, así que basta con introducir tu origen y destino, por ejemplo de Nueva Gerona a Santa Fe, para conocer el costo antes de pedir." },
    ],
  },
};
