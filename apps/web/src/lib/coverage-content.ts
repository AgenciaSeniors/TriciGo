// Unique, reviewed SEO copy per Cuban province. Keyed by province value
// (CUBA_PROVINCES key in @tricigo/utils). Generated from a write -> verify ->
// dedup-critic -> rewrite agent workflow, then committed as static data.
// Each block is genuinely specific to its province (its own municipalities,
// geography); Spanish, neutral Cuban tone, no fabricated statistics.

import type { ProvinceContent } from './coverage';

export const PROVINCE_CONTENT: Record<string, ProvinceContent> = {
  pinar_del_rio: {
    metaDescription: "Pide tu transporte en Pinar del Río con TriciGo: triciclo, moto, auto o mensajería bajo demanda. Precio claro antes de confirmar y viaje seguido en tiempo real.",
    intro: "Pinar del Río es la provincia más occidental de Cuba, de Viñales y sus mogotes a los campos de tabaco de San Juan y Martínez. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app y mira si hay alguno disponible y cuánto cuesta el viaje antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Pinar del Río?", a: "Abre la app de TriciGo, indica tu punto de recogida y destino dentro de Pinar del Río, y elige triciclo como tipo de vehículo. Verás el precio estimado antes de confirmar y podrás seguir el viaje en tiempo real. En Pinar del Río el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
      { q: "¿En qué municipios de Pinar del Río está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En localidades como Pinar del Río, Viñales, Consolación del Sur, San Luis, San Juan y Martínez, La Palma, Los Palacios, Minas de Matahambre, Guane, Mantua y Sandino el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Pinar del Río?", a: "El precio depende del tipo de vehículo (triciclo, moto o auto), la distancia y el tiempo del trayecto. Con TriciGo ves el estimado en CUP antes de confirmar, sin sorpresas. Puedes pagar en efectivo o con créditos TriciCoin desde la propia app." },
    ],
  },
  artemisa: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Artemisa con TriciGo. Transporte bajo demanda con precio claro y conductores verificados. Consulta la disponibilidad.",
    intro: "La provincia de Artemisa va de la costa norte de Bahía Honda y Mariel a las llanuras del sur de Güira de Melena y Alquízar, con la ciudad de Artemisa y San Antonio de los Baños en el medio. Aquí el servicio está empezando y depende de que haya conductores cerca: en la app ves si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Artemisa?", a: "Abre la app de TriciGo, indica tu punto de recogida y tu destino dentro de Artemisa, y elige triciclo como tipo de vehículo. Verás el precio estimado antes de confirmar; al aceptar, podrás seguir al conductor en el mapa en tiempo real hasta que llegue. Como en Artemisa el servicio está empezando, depende de que haya conductores cerca; la app te muestra si hay alguno antes de que confirmes." },
      { q: "¿En qué municipios de Artemisa está disponible TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En municipios como Artemisa, Mariel, Bauta, San Antonio de los Baños, Güira de Melena, Guanajay y San Cristóbal el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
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
    intro: "Mayabeque va de San José de las Lajas, la cabecera provincial, a los pueblos agrícolas del valle y la costa sur. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app para ver si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo o un auto en Mayabeque?", a: "Descarga la app de TriciGo, indica tu punto de recogida y tu destino dentro de Mayabeque, y elige entre triciclo, moto, auto o mensajería. Verás el precio estimado antes de confirmar y podrás seguir el viaje en tiempo real con conductores verificados. En Mayabeque TriciGo está empezando y depende de que haya conductores cerca, así que abre la app y mira si hay alguno disponible antes de confirmar." },
      { q: "¿En qué municipios de Mayabeque está disponible TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En áreas como San José de las Lajas, Güines, Batabanó, Bejucal y Quivicán el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Mayabeque y cómo se paga?", a: "El precio se calcula según la distancia y el tipo de vehículo, y siempre lo ves estimado en CUP antes de confirmar el viaje. Puedes pagar en efectivo o con créditos TriciCoin desde la propia app, sin sorpresas al finalizar." },
    ],
  },
  matanzas: {
    metaDescription: "Pide transporte en Matanzas con TriciGo: triciclo, moto, auto o mensajería. Viajes con precio claro y seguimiento en tiempo real a medida que llegamos a tu zona.",
    intro: "La provincia de Matanzas reúne la ciudad de los puentes, Cárdenas, Jovellanos y Colón. Aquí el servicio está empezando y depende de que haya conductores cerca: la app te muestra si hay alguno disponible y el precio antes de que confirmes.",
    faqs: [
      { q: "¿Cómo pido un triciclo o un viaje en Matanzas?", a: "Descarga la app de TriciGo, indica tu punto de recogida y tu destino dentro de Matanzas, y elige el tipo de servicio: triciclo, moto, auto o mensajería. Verás el precio estimado antes de confirmar y, una vez aceptado, podrás seguir al conductor en tiempo real. En Matanzas el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
      { q: "¿En qué municipios de Matanzas está disponible TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Matanzas, Cárdenas, Colón, Jovellanos y el resto de la provincia el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Matanzas y cómo se paga?", a: "El precio depende de la distancia, el tipo de vehículo y la ruta dentro de la provincia. Siempre ves el estimado en CUP antes de confirmar, sin sorpresas. Puedes pagar en efectivo al conductor o con créditos TriciCoin desde tu billetera en la app." },
    ],
  },
  villa_clara: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Villa Clara con TriciGo. Transporte bajo demanda en Santa Clara, Sagua la Grande, Remedios y más. Paga en CUP.",
    intro: "Villa Clara está en el centro de Cuba, con cabecera en Santa Clara y municipios como Sagua la Grande y Remedios. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app para ver si hay alguno disponible en tu zona y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Villa Clara?", a: "Abre la app de TriciGo, indica tu punto de recogida y destino dentro de Villa Clara, por ejemplo en Santa Clara, Sagua la Grande o Remedios, y elige triciclo como tipo de servicio. Verás el precio estimado en CUP antes de confirmar y podrás seguir al conductor en tiempo real. Como en Villa Clara el servicio está empezando, depende de que haya conductores cerca; la app te muestra si hay alguno antes de que confirmes." },
      { q: "¿Cuánto cuesta un viaje en Villa Clara?", a: "El precio depende de la distancia, el tiempo y el servicio que elijas (triciclo, moto o auto). TriciGo te muestra siempre el estimado en CUP antes de que confirmes, sin sorpresas. Puedes pagar en efectivo o con créditos TriciCoin desde la app." },
      { q: "¿En qué municipios de Villa Clara está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En Santa Clara y municipios como Placetas, Caibarién, Camajuaní, Manicaragua o Santo Domingo el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
    ],
  },
  cienfuegos: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Cienfuegos con TriciGo. Transporte bajo demanda con precio claro y conductores verificados. Consulta tu zona.",
    intro: "La provincia de Cienfuegos va de la ciudad junto a la bahía a Cumanayagua y Aguada de Pasajeros. Aquí el servicio está empezando y depende de que haya conductores cerca: en la app ves si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Cienfuegos?", a: "Abre la app de TriciGo, escribe tu punto de recogida y destino dentro de Cienfuegos, elige triciclo como tipo de vehículo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue. En Cienfuegos TriciGo está empezando y depende de que haya conductores cerca, así que abre la app y mira si hay alguno disponible antes de confirmar." },
      { q: "¿En qué municipios de Cienfuegos está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Cienfuegos y municipios como Palmira, Cruces, Cumanayagua, Lajas, Rodas, Abreus y Aguada de Pasajeros el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Cienfuegos?", a: "El precio depende de la distancia, el tiempo y el tipo de vehículo que elijas (triciclo, moto o auto). TriciGo te muestra el estimado en CUP antes de que confirmes, sin sorpresas. Puedes pagar en efectivo o con créditos TriciCoin desde la app." },
    ],
  },
  sancti_spiritus: {
    metaDescription: "Pide triciclo, moto, auto o mensajería con TriciGo en Sancti Spíritus. Transporte bajo demanda en Trinidad, Cabaiguán, Yaguajay y más. Precio claro y viaje en vivo.",
    intro: "Sancti Spíritus va de la ciudad junto al río Yayabo a Trinidad, Cabaiguán y Yaguajay. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app y mira si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Sancti Spíritus?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro de Sancti Spíritus, elige triciclo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue. En Sancti Spíritus el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
      { q: "¿En qué municipios de Sancti Spíritus está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En Sancti Spíritus, Trinidad, Cabaiguán, Yaguajay, Jatibonico, Taguasco, Fomento y La Sierpe el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cómo se paga un viaje en Sancti Spíritus?", a: "Puedes pagar en efectivo en pesos cubanos (CUP) o con créditos TriciCoin dentro de la app. El precio estimado aparece antes de confirmar, sin sorpresas, y cada viaje cuenta con botón SOS y conductores verificados." },
    ],
  },
  ciego_de_avila: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Ciego de Ávila con TriciGo. Transporte bajo demanda en Morón, Chambas y más, con precio claro y pago en CUP.",
    intro: "Ciego de Ávila tiene su cabecera en la Ciudad de los Portales y a Morón al norte, camino de los cayos. Aquí el servicio está empezando y depende de que haya conductores cerca: la app te dice si hay alguno disponible y el precio antes de que confirmes.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Ciego de Ávila?", a: "Abre la app de TriciGo, escribe tu punto de recogida y destino dentro de Ciego de Ávila, elige triciclo como tipo de vehículo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir el viaje en tiempo real. Como en Ciego de Ávila el servicio está empezando, depende de que haya conductores cerca; la app te muestra si hay alguno antes de que confirmes." },
      { q: "¿En qué municipios de Ciego de Ávila está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Ciego de Ávila y municipios como Morón, Chambas, Majagua o Primero de Enero el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Ciego de Ávila?", a: "El precio depende de la distancia, el tipo de vehículo (triciclo, moto o auto) y la ruta dentro de la provincia. Con TriciGo siempre ves el estimado en CUP antes de confirmar, sin sorpresas ni regateos. Puedes pagar en efectivo o con créditos TriciCoin desde la misma app." },
    ],
  },
  camaguey: {
    metaDescription: "Pide transporte en Camagüey con TriciGo: triciclo, moto, auto o mensajería bajo demanda. Precio claro antes de confirmar y seguimiento del viaje en la app.",
    intro: "Camagüey es la provincia más extensa de Cuba, con municipios lejanos entre sí como Florida, Guáimaro, Nuevitas y Santa Cruz del Sur. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app para ver si hay alguno disponible y el estimado antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Camagüey?", a: "Abre la app de TriciGo, marca tu punto de recogida y tu destino dentro de Camagüey, elige triciclo (o moto, auto o mensajería) y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue. En Camagüey TriciGo está empezando y depende de que haya conductores cerca, así que abre la app y mira si hay alguno disponible antes de confirmar." },
      { q: "¿En qué municipios de Camagüey está disponible TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Camagüey y municipios como Florida, Vertientes, Nuevitas, Guáimaro o Santa Cruz del Sur el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Camagüey y cómo se paga?", a: "El precio depende de la distancia, el tipo de vehículo y el recorrido. La app te muestra un estimado en CUP antes de confirmar, sin sorpresas ni regateos. Puedes pagar en efectivo o con créditos TriciCoin dentro de la aplicación." },
    ],
  },
  las_tunas: {
    metaDescription: "Pide transporte en Las Tunas con TriciGo: triciclo, moto, auto o mensajería en la ciudad, Puerto Padre o Amancio. Precio claro antes de confirmar y seguimiento en vivo.",
    intro: "En la provincia de Las Tunas los viajes unen Puerto Padre y Manatí, sobre la costa norte, con Amancio, Jobabo y Colombia, los pueblos de los antiguos centrales azucareros del sur. Aquí el servicio está empezando y depende de que haya conductores cerca: en la app ves si hay alguno disponible y el estimado en CUP antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo o una moto en la ciudad de Las Tunas?", a: "Abre la app de TriciGo, fija tu punto de recogida y tu destino dentro de la provincia (por ejemplo, en el centro de la ciudad de Las Tunas o hacia Puerto Padre), elige triciclo o moto y confirma. Verás el precio estimado en CUP antes de aceptar y, una vez asignado un conductor verificado, podrás seguir su llegada en tiempo real. En Las Tunas el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
      { q: "¿Sirve TriciGo para ir de Amancio o Jobabo hasta la ciudad de Las Tunas?", a: "Para distancias entre municipios del sur, como Amancio, Colombia o Jobabo, y la cabecera provincial, el auto es la opción más cómoda, ya que cubre kilómetros que el triciclo no alcanza. Como en Las Tunas el servicio está empezando, depende de que haya conductores cerca; la app te muestra si hay alguno antes de que confirmes." },
      { q: "¿En qué municipios de Las Tunas está disponible TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Las Tunas, Puerto Padre y Manatí en la costa norte, y Jesús Menéndez, Majibacoa, Jobabo, Colombia y Amancio el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
    ],
  },
  holguin: {
    metaDescription: "Pide transporte en Holguín con TriciGo: triciclo, moto, auto o mensajería en la ciudad de los parques, Gibara, Banes, Moa, Mayarí y más. Mira el precio antes de viajar.",
    intro: "Holguín está en el nororiente de Cuba: la ciudad de los parques, al pie de la Loma de la Cruz, la costa de Gibara y Banes y la sierra minera de Moa. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app y mira si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en la ciudad de Holguín?", a: "Abre la app de TriciGo, marca tu recogida y destino dentro de Holguín (por ejemplo del Parque Calixto García a un reparto cercano), elige triciclo y confirma. Verás el precio estimado antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue. En Holguín TriciGo está empezando y depende de que haya conductores cerca, así que abre la app y mira si hay alguno disponible antes de confirmar." },
      { q: "¿En qué municipios de Holguín funciona TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Holguín y municipios como Gibara, Banes, Rafael Freyre, Mayarí, Moa, Antilla, Báguanos, Cacocum, Calixto García, Cueto, Urbano Noris, Frank País y Sagua de Tánamo el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Sirve TriciGo para ir de Holguín a la costa o a Moa?", a: "Puedes pedir un auto o una moto para trayectos más largos, como salir hacia Gibara o Banes en la costa norte o hacia la zona de Moa y Mayarí en el oriente. En Holguín el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
    ],
  },
  granma: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Granma con TriciGo. Transporte bajo demanda en Bayamo, Manzanillo y más, con precio claro y pago en CUP.",
    intro: "Granma va de Bayamo, la ciudad del himno, a Manzanillo, junto al golfo de Guacanayabo. Aquí el servicio está empezando y depende de que haya conductores cerca: la app te dice si hay alguno disponible y el estimado antes de que confirmes.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Granma?", a: "Abre la app de TriciGo, indica tu punto de recogida y tu destino dentro de Granma, por ejemplo en Bayamo o Manzanillo, y elige triciclo. Verás el precio estimado en CUP antes de confirmar; luego sigues al conductor en tiempo real hasta que llegue. Como en Granma el servicio está empezando, depende de que haya conductores cerca; la app te muestra si hay alguno antes de que confirmes." },
      { q: "¿En qué municipios de Granma está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En Bayamo, Manzanillo y municipios como Jiguaní, Yara, Niquero o Guisa el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cómo pago mi viaje en Granma?", a: "Puedes pagar en efectivo en CUP o con créditos TriciCoin desde tu billetera en la app. En ambos casos ves el estimado antes de confirmar, así sabes cuánto costará el trayecto. Para mensajería, moto o auto el precio también se muestra por adelantado según el tipo de servicio y la distancia." },
    ],
  },
  santiago_de_cuba: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Santiago de Cuba con TriciGo. Transporte bajo demanda, precio claro antes de confirmar y conductores verificados.",
    intro: "La provincia de Santiago de Cuba va de la ciudad cabecera a Palma Soriano, Contramaestre y San Luis. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app para ver si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Santiago de Cuba?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro de Santiago de Cuba y elige la opción de triciclo. Verás el precio estimado antes de confirmar y, una vez aceptado el viaje, podrás seguir al conductor en tiempo real. En Santiago de Cuba TriciGo está empezando y depende de que haya conductores cerca, así que abre la app y mira si hay alguno disponible antes de confirmar." },
      { q: "¿En qué municipios de Santiago de Cuba está TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En Santiago de Cuba, Palma Soriano, Contramaestre, San Luis, Songo-La Maya, Mella, Segundo Frente, Tercer Frente y Guamá el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en Santiago de Cuba?", a: "El precio depende de la distancia, el tipo de vehículo (triciclo, moto o auto) y las condiciones del momento. Con TriciGo siempre ves el costo estimado en pesos cubanos (CUP) antes de confirmar, sin sorpresas al final. Puedes pagar en efectivo o con créditos TriciCoin, según lo que prefieras para cada trayecto." },
    ],
  },
  guantanamo: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Guantánamo con TriciGo. Transporte bajo demanda en la ciudad, Baracoa, Caimanera, Maisí e Imías, con precio claro en CUP.",
    intro: "Guantánamo es el extremo oriental de Cuba, de la ciudad cabecera a Baracoa y Maisí. Aquí el servicio está empezando y depende de que haya conductores cerca: en la app ves si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en la ciudad de Guantánamo?", a: "Abre la app de TriciGo, indica tu punto de recogida y tu destino dentro de la ciudad de Guantánamo, selecciona el triciclo y confirma. Verás el precio estimado en CUP antes de aceptar y podrás seguir al conductor en tiempo real hasta que llegue. En Guantánamo el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
      { q: "¿En qué municipios de Guantánamo está disponible TriciGo?", a: "TriciGo funciona sobre todo en La Habana. En la ciudad de Guantánamo, Caimanera, Baracoa, San Antonio del Sur, Imías, Yateras o El Salvador el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu municipio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Sirve TriciGo para llegar a Baracoa o Maisí?", a: "Baracoa y Maisí están separados de la cabecera por la cordillera y carreteras de montaña como La Farola, así que las distancias son largas. Revisa en la app la cobertura disponible en cada municipio. Como en Guantánamo el servicio está empezando, depende de que haya conductores cerca; la app te muestra si hay alguno antes de que confirmes." },
    ],
  },
  isla_de_la_juventud: {
    metaDescription: "Pide triciclo, moto, auto o mensajería en Isla de la Juventud con TriciGo. Transporte bajo demanda en Nueva Gerona y Santa Fe, precio claro en CUP o TriciCoin.",
    intro: "Isla de la Juventud es el municipio especial al sur de la isla principal de Cuba, con Nueva Gerona a orillas del río Las Casas. Aquí TriciGo está empezando y depende de que haya conductores cerca: abre la app y mira si hay alguno disponible y el precio antes de confirmar.",
    faqs: [
      { q: "¿Cómo pido un triciclo en Nueva Gerona o el resto de la Isla?", a: "Abre la app de TriciGo, escribe tu punto de recogida y tu destino dentro del municipio especial, elige triciclo y verás el precio estimado en CUP antes de confirmar. Al aceptar, te asignamos un conductor verificado y puedes seguir el viaje en tiempo real. En la Isla TriciGo está empezando y depende de que haya conductores cerca, así que abre la app y mira si hay alguno disponible antes de confirmar." },
      { q: "¿En qué zonas de Isla de la Juventud está TriciGo?", a: "Isla de la Juventud es un municipio especial único, sin subdivisiones: Nueva Gerona es la cabecera y existen núcleos como Santa Fe, La Fe y La Demajagua. TriciGo funciona sobre todo en La Habana; en la Isla el servicio está empezando y depende de que haya conductores cerca, así que abre la app en tu barrio y mira si hay alguno disponible antes de confirmar." },
      { q: "¿Cuánto cuesta un viaje en la Isla?", a: "El precio depende de la distancia, el tipo de vehículo que elijas (triciclo, moto o auto) y la ruta. Con TriciGo siempre ves el estimado en CUP antes de confirmar, sin sorpresas ni regateo. Puedes pagar en efectivo o con créditos TriciCoin desde la app. El estimado se calcula al momento, así que basta con introducir tu origen y destino, por ejemplo de Nueva Gerona a Santa Fe, para conocer el costo antes de pedir. En la Isla el servicio está empezando y depende de que haya conductores cerca: antes de confirmar, la app te dice si hay alguno disponible." },
    ],
  },
};
