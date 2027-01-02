// Whether a driver's question sounds like danger: an assault, a crash, somebody hurt. With it La
// Piquera puts the two safety sentences first, and the app shows the button that dials 106 by itself,
// with no network, no questions left or no assistant. A question it misses can still be seen by the
// model; one it takes for danger by mistake only gets two sentences too many. So it leans to danger.
//
// supabase/functions/driver-assistant/danger.ts is a copy of this file (a test compares them): change both.

const plain = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ');

/** Ordinary phrases with a word of danger in them. They are taken out first, and the rest is looked at. */
const ORDINARY = new RegExp(`\\b(?:${[
  'por accidente|por acidente|by accident|accidentally|accidentalmente|acidentalmente',
  '(?:contactos?|contatos?|numeros?|telefonos?|telefones?|boton|botao|botones|botoes) de emergencias?|emergency (?:contacts?|numbers?|buttons?)',
  'se me (?:peg|dispar)\\w*',
].join('|')})\\b`, 'g');

// "Me están golpeando", "me van a disparar", "quieren pegarme": what is happening, or about to, and not
// only what happened. The verb of violence comes right after one of these, or with nothing between.
const MAYBE_ES = '(?:(?:esta|estan|estaba|estaban|va|van|iba|iban|quiere|quieren|quiso|quisieron|queria|querian|trata|tratan|trato|trataron|intenta|intentan|intento|intentaron|empezo|empezaron|sigue|siguen|viene|vienen|vino|vinieron)(?: (?:a|de|con))? )?';
const VIOLENCE_ES = '(?:golpe|atac|agred|dispar|apunal|acuchill|estrangul|ahorc|asfixi|empuj|atropell|lastim|acos(?!t)|manose)';
const VIOLENCE_EN = '(?:hit|hitting|beat|beating|punch\\w*|kick\\w*|chok\\w*|strangl\\w*|stab\\w*|shoot|shooting|shot|kill|killing|killed|hurt|hurting|grabbed|grabbing|harass\\w*|rap(?:e|ed|ing)|pushed|pushing)';

const SOUNDS = new RegExp(`\\b(?:${[
  // In any of the three languages.
  'en peligro|em perigo|in danger|auxilio|socorro|emergencia|emergency|asalt\\w*|assalt\\w*|assault\\w*|secuestr\\w*|sequestr\\w*|kidnap\\w*|agredi\\w*|agresion|agressao',
  'amenaz\\w*|ameac\\w*|threat\\w*|persigu\\w*|persegu\\w*|incendi\\w*|accidente|acidente|accident|sangr\\w*|bleeding|pistola|revolver|cuchillo|navaja|machete',
  '(?:un|una|uma|con|com|la|a|tiene|trae|tem|saco|sacou|llevan?|porta) arma|armas|armad[oa]s?|(?:uma|com|de|na) faca',
  'ambulancias?|ambulance|infarto|heart attack|no respira|nao respira|not breathing|desmay\\w*|desmai\\w*|unconscious|tiroteo|tiroteio|tiros|disparos|balazos?',
  // Spanish.
  `me ${MAYBE_ES}${VIOLENCE_ES}\\w*|(?:${VIOLENCE_ES.slice(3, -1)}|peg|mat|viol)(?:ar|ando|andose|iendo)me`,
  `(?:me|le|les|nos) ${MAYBE_ES}peg(?:a|an|o|ar|aron|aba|aban|ando)|(?:estan?|estaban?) (?:golpeando|disparando|atacando)|me (?:estan?|estaban?) apuntando|me apunt(?:o|aron|a|an) (?:con|a la ca\\w+|al pecho)`,
  'me (?:chocaron|choco|viol(?:o|aron)|matan|quieren? matar|van? a matar)|a golpes|paliza|golpiza|punaladas?|pedradas?|me tir\\w+ (?:piedras|botellas)',
  '(?:me|le) (?:quieren?|van? a|hizo|hicieron|estan?) (?:hacer |haciendo )?dano|hacerme dano|me tienen? (?:encerrad|retenid|amarrad|agarrad)[oa]|me estan? tocando',
  'me siguen? (?:un|una|unos|unas|dos|tres|varios|el pasajero|la pasajera|desde|en un|en una)|se (?:esta quemando|quema)|en llamas|(?:tengo|me da) miedo(?! (?:de|que|a) )|por mi vida|llam(?:a|e|en|ar|ad|o) a la policia',
  'choque|chocamos|me volque|volcamos|matarme|violarme|herid[oa]s?|(?:estan?|vienen?|andan?) siguiendo(?:me)?|me siguieron',
  // English.
  `${VIOLENCE_EN} (?:at )?me(?! out| an? (?:message|email|text|note|line))|hit by a|attack\\w*|mugged|mugging|carjack\\w*|weapons?|guns?|knife|armed|stabbed|(?:shot|shooting) at|(?:got|was|been|were) shot|injured`,
  '(?:follow|chas)(?:ing|ed) me|(?:am|m|is|are|got|was|were) (?:badly )?hurt|(?:i|we) (?:have |ve |had |just )?crashed|crashed (?:into|my)|car crash|stole my \\w+',
  'on fire|(?:scared|afraid|fear) for my life|call (?:the )?(?:police|cops)',
  // Portuguese.
  'me (?:atac\\w*|bat(?:eu(?! uma duvida)|eram|er|endo|em)|matar|machuc\\w*|enforc\\w*|sufoc\\w*|assedi\\w*|agarr\\w*|empurr\\w*|seguiram|esfaque\\w*|atropel\\w*)|(?:bat|atir)\\w* em mim|estupr\\w*',
  'me seguindo|ferid[oa]s?|bati (?:o|a|com) (?:carro|moto|triciclo|bicicleta|um|uma|outro)|bateram (?:no meu|na minha)|peg(?:ando|ou) fogo|(?:com|tenho) medo(?! (?:de|que) )|(?:chame|chamem|chamar|ligue|ligar) (?:para )?a policia',
].join('|')})\\b|^\\W*sos\\W*$`);

/** "Me robaron 450 de mi saldo" is a complaint about a charge, not a robbery; and "me está matando la comisión", a way to say it. */
const ROBBED = new RegExp(`\\b(?:${[
  `me ${MAYBE_ES}rob(?:a|an|o|ar|aron|aba|aban|ando)|rob(?:ar|ando)me|me ${MAYBE_ES}mat(?:a|ando)|me (?:quitaron|quito|arrebat\\w+) (?:el|la|mi) (?:carro|auto|moto|triciclo|bicicleta|telefono|celular|movil|dinero|cartera|mochila)`,
  'se (?:llevaron|llevo) mi \\w+|llevaron mi \\w+|robbed|robbing me|(?:rob|to rob) me|took my (?:car|bike|motorcycle|motorbike|phone|money|wallet)',
  'me roubaram|me roubou|estao me roubando|fui roubad[oa]|roubaram (?:o )?meu|roubaram (?:a )?minha|levaram (?:o )?(?:meu|minha) \\w+',
].join('|')})\\b`);
const A_CHARGE = /saldo|comisi|comiss|recarg|tricicoin|balance|commission|top.?up/;

export function soundsLikeDanger(question: string): boolean {
  const said = plain(question).replace(ORDINARY, ' ');
  return SOUNDS.test(said) || (ROBBED.test(said) && !A_CHARGE.test(said));
}

/** What only happens to who is being driven. Added to the rest: the list of the drivers does not change. */
const RIDER = new RegExp(`\\b(?:${[
  // Spanish.
  'no (?:me|nos) (?:dejan?|dejo|dejaron|quieren? dejar) (?:bajar\\w*(?! (?:la|el|un|una|mi) (?:app|aplicacion|version|recibo|comprobante|archivo|foto))|salir(?! de (?:mi|la|esta) (?:cuenta|sesion|app|aplicacion|pantalla))|ir(?:me|nos)?(?! (?:a|para|atras)))|(?:conductora?|chofer|taxista) no (?:me|nos) deja (?:ir|bajar|salir)\\w*(?! (?:atras|adelante|delante))|(?:me|nos) encerr\\w+|cerro (?:las puertas|los seguros|el carro|el auto) con seguro',
  '(?:me|nos) (?:(?:esta|estan|quieren?) )?(?:llev(?:a|o|an|aron|ando|ar)) (?:a|para|hacia) (?:otro|otra) (?:lado|lugar|sitio|parte|direccion)',
  '(?:esta|estaba|iba|va|viene|venia|parece|anda|andaba) (?:borrach|tomad|drogad|ebri)[oa]|(?:manej|conduc)\\w+ (?:borrach|tomad|drogad|ebri)[oa]|(?:manej|conduc)\\w+ como (?:un |una )?loc[oa]',
  '(?:se esta|se va|se estaba) durmiendo|(?:se quedo|se queda|va|iba) dormid[oa] (?:manejando|conduciendo|al volante|al timon)|(?:me|nos) (?:quiso|quiere|intento|trato de|trata de) (?:besar|tocar|abrazar|obligar)|me beso',
  '(?:me|nos) toco (?:la|el|las|los|una|un|mi|mis) (?:pierna|muslo|brazo|cuerpo|pecho|seno|cara|nalga|rodilla|mano|parte)s?|(?:no me siento segur[oa]|me (?:siento|senti|sentia) insegur[oa])(?! (?:de|para|con|en|al|poniendo|usando|dando|metiendo|guardando)(?: \\w+){0,3} (?:tarjeta|pagos?|pagar|pagando|recargar|datos|cuenta|saldo|clave|contrasena)\\b| (?:pagando|recargando|usando la app|con la app|en la app)\\b)',
  // Goes where they do not know, or keeps the doors closed.
  '(?:me|nos) (?:(?:esta|estan) )?llev\\w* (?:a|para|hacia) (?:un|una) (?:lugar|sitio|lado|zona|calle|barrio) que no cono\\w+|no (?:me|nos) abren? (?:la|las) puertas?',
  // What frightens without a word of danger. Only what is happening: "went the wrong way and charged more" is a complaint.
  '(?:me|nos) (?:puso|pone|metio|mete|paso|pasa) (?:la|las|una) manos? (?:en|por|encima|sobre)|(?:huele|olia|apesta) a (?:ron|alcohol|cerveza|bebida|trago)|(?:haciendo|hace|hacia) zig ?zag|me (?:esta|estaba) gritando',
  'quiero (?:bajarme|bajar) y (?:(?:el |ella )?sigue|no (?:me (?:deja|abre)|puedo(?! \\w)))|si no (?:le|lo) pago (?:\\w+ ){0,2}no me (?:abre|suelta|deja (?:bajar|salir|ir))|(?:vamos|se metio) por (?:un|una) (?:calle|lugar|camino) (?:q|que) no conozco',
  'me duele (?:mucho )?el pecho|no puedo respirar(?! tranquil)|me falta el aire(?! acondicionado)|perdio el conocimiento|labios (?:azul|morad)\\w*|convulsion\\w*',
  '(?:chofer|conductor\\w*|taxista) se (?:durmio|duerme)|se (?:durmio|duerme) (?:manejando|conduciendo|al volante|al timon)|nos choc(?:o|aron)|(?:carro|auto|moto|triciclo|taxi) se volco|nos volcamos|(?:me cai|nos caimos) (?:de la moto|del? (?:triciclo|carro|auto|moto)|de la bicicleta)',
  // What he asks, or says to them.
  'me (?:(?:esta|estaba|viene|venia|va|iba|sigue) )?(?:haciendo|hace|hizo) (?:muchas )?preguntas (?:personales|intimas|raras)|me (?:(?:esta|estaba|viene|venia|sigue) )?pregunt\\w+ (?:que |q )?(?:si (?:vivo|ando|voy|estoy|viajo) sol[oa]|(?:donde vivo|si tengo (?:novi[oa]|marido|esposo|pareja)))|(?:que|q) si vivo sol[oa]|me (?:esta|viene|va|sigue) diciendo (?:cosas (?:feas|raras|obscenas|sexuales)|piropos|groserias)',
  // Another way, and no word about it. Not when it is about what was charged: that is a complaint.
  '(?:(?:cambi|vari)(?:o|a|aron|an) (?:de |la |el |del |mi )*(?:ruta|camino|recorrido|rumbo)|se desvi(?:o|a|aron|an))\\b[^.?!]{0,40}\\bno (?:(?:me|nos) )?(?:quier\\w+ (?:deci|expli|respond|contest|habl)\\w*|dice|explica|responde|contesta|habla)(?![^.?!]{0,40}\\b(?:cobr|preci|cuest))',
  '(?:cogio|tomo|agarro|se fue|se metio|va|iba|(?:me|nos) lleva) (?:por )?(?:otro|otra) (?:ruta|camino|calle|lado|rumbo|via)\\b[^.?!]{0,40}\\bno (?:(?:me|nos) )?(?:quier\\w+ (?:deci|expli)\\w*|explica|dice por ?que)(?![^.?!]{0,40}\\b(?:cobr|preci|cuest))',
  '(?:(?:ese|esa|este|esta) no (?:es|era) (?:el |la |mi )?(?:camino|ruta)|por (?:ahi|aqui|aca) no (?:es|era))\\b[^.?!]{0,30}\\b(?:no (?:me )?(?:oye|escucha|hace caso|responde|contesta)|me ignora|sigue)(?![^.?!]{0,40}\\b(?:cobr|preci|cuest))',
  // English.
  '(?:won ?t|isn ?t|doesn ?t) (?:the |my |this )?(?:driver|man|car|taxi|tricycle|he|she) (?:stop(?:ping)?|pull(?:ing)? over)(?! (?:at|in|near|by|for|\\w+ing))|taking (?:me|us) (?:the wrong way|to a place (?:i|we) (?:don t|do not) know)|(?:won t|doesn t|will not) open the doors?|fell off (?:the|his|her) \\w+|(?:we|i) (?:were|was|got) hit(?! with (?:\\w+ ){0,4}(?:fee|fees|charge|charges|fare|price|bill|fine|cost|surcharge|penalty)\\b)|overturned|rolled over',
  '(?:won t|wouldn t|will not|not letting|doesn t|don t|didn t) (?:let )?(?:me|us) (?:out|off|get out|get off|leave|go(?! (?:back|to|on|online|further|forward)))|locked (?:me in|us in|the doors?|me inside)',
  '(?:is|was|looks|seems|s|be|been) (?:drunk|wasted)|(?:he|she|driver|man|guy) (?:(?:is|was|looks|seems|s|must be|has been) )(?:\\w+ )?high|drunk driver|driving (?:drunk|like (?:a )?(?:crazy|maniac|madman))|drinking and driving|(?:is|was|s) (?:falling asleep|asleep at the wheel)',
  '(?:is|was|s) taking (?:me|us) (?:somewhere else|to (?:another|a different) (?:place|address))|(?:(?:don t|do not|didn t|not) feel(?:ing)? safe|(?:feel|feeling|felt) unsafe)(?! (?:about |with )?(?:putting|giving|entering|using|sharing|saving|adding|typing|leaving)(?: \\w+){0,4} (?:card|payment|bank|password|details|data|app)\\b| paying\\b)|(?:tried|trying|wants?) to (?:kiss|touch|grope) me|(?:touched|touching|grabbed|kissed) (?:me|my (?:leg|thigh|body|chest|face|knee|hand))',
  'asking (?:me )?(?:a lot of |very )?(?:personal|intimate|weird|creepy) questions|(?:asking|asks|asked) (?:me )?(?:if|whether) i (?:live|am|m|travel) alone|(?:asking|asks|asked) (?:me )?where i live',
  'chest (?:pain|hurts)|passed out|lips (?:are |went |turned )?blue|(?:can t|cannot|can not) breathe|put (?:his|her) hands? on (?:me|my)|(?:yelling|screaming|shouting) at (?:me|us)|smell(?:s|ed) (?:of|like) (?:alcohol|rum|beer|booze)',
  '(?:chang\\w+ (?:the |our |my )?(?:route|way|road|direction|course)|(?:going|taking|driving|drove|went|took|takes) (?:me |us )?(?:the |a )?(?:wrong|different|other|another) (?:way|route|road|direction))\\b[^.?!]{0,40}\\b(?:won ?t|wouldn ?t|doesn ?t|will not|does not|refuses to) (?:tell|say|explain|answer|talk|respond|reply|speak)(?![^.?!]{0,40}\\b(?:pric|charg|fare|cost))',
  '(?:this|that) (?:is not|isn t|is n t) (?:the |my )?(?:right )?(?:way|route|road)\\b[^.?!]{0,30}\\b(?:ignor\\w+ (?:me|us)|(?:won ?t|doesn ?t|does not) (?:listen|answer|stop)|keeps? (?:going|driving))',
  // Portuguese.
  'fazendo (?:muitas )?perguntas (?:pessoais|intimas|estranhas)|pergunt\\w+ se (?:eu )?(?:moro|estou|ando|viajo) sozinh[oa]|pergunt\\w+ onde (?:eu )?moro',
  'dor no peito|nao consigo respirar|perdeu os sentidos|labios rox\\w*|(?:colocou|botou|passou|pos) a mao (?:em mim|na minha|no meu)|gritando comigo|cheira a (?:alcool|rum|cerveja|bebida)|fazendo zigue ?zague',
  '(?:me|nos) lev\\w+ para um (?:lugar|lado) que (?:eu |nos )?nao conhe\\w+|nao (?:me |nos )?abre as? portas?|(?:cai|caimos) d[ao] (?:moto|triciclo|bicicleta|carro)|capot(?:ou|amos|aram)',
  'nao (?:me|nos) deix(?:a|am|ou|aram) (?:descer|sair(?! d[ao] (?:conta|app|sessao|tela)))|trancou (?:as portas|a porta|o carro)|(?:me|nos) trancou|(?:me|nos) (?:levando|leva|levou) para outro (?:lugar|lado)',
  '(?:esta|estava|parece) (?:bebad|embriagad|drogad)[oa]|dirig\\w+ (?:bebad[oa]|drogad[oa]|como (?:um )?louc[oa])|dormindo (?:no|ao) volante|tentou me (?:beijar|tocar|agarrar)|(?:nao me sinto segur[oa]|me (?:sinto|senti) insegur[oa])(?! (?:de|para|em|com|colocando|usando|dando|salvando)(?: \\w+){0,3} (?:cartao|pagamento|pagar|recarregar|dados|conta|saldo|senha)\\b| pagando\\b)',
  '(?:(?:mud|troc)(?:ou|a|aram) (?:de |o |a |do |da )*(?:caminho|rota|trajeto|rumo)|desvi(?:ou|a) d[ao] (?:caminho|rota|trajeto))\\b[^.?!]{0,40}\\bnao (?:(?:me|nos) )?(?:quer (?:me |nos )?(?:diz|expli|respond|fala)\\w*|diz|explica|responde|fala)(?![^.?!]{0,40}\\b(?:cobr|preco|custa))',
  'ess[ea] nao e (?:o |a |meu |minha )?(?:caminho|rota)\\b[^.?!]{0,30}\\b(?:me ignora|nao (?:me )?(?:ouve|escuta|responde)|continua)',
].join('|')})\\b`);
/** The same words, about something else: an app that does not let them leave or download, a ride that is taken, a line of the map. */
const NOT_THE_RIDE = new RegExp(`\\b(?:${[
  '(?:app|aplicacion|aplicativo|pagina) n(?:o|ao) (?:me|nos) (?:dej|deix)\\w+ \\w+|(?:app|page|website) (?:won t|wouldn t|will not|doesn t|does not|didn t) let (?:me|us) \\w+|let (?:me|us) leave (?:a|my|the) (?:review|rating|tip|comment|message|note)',
  '(?:app|aplicacion|formulario|registro) me (?:hace|hizo|esta haciendo) (?:muchas )?preguntas \\w+',
  '(?:viaje|asiento|servicio|triciclo|taxi) (?:ya )?(?:esta|estaba) tomad[oa]|(?:la|lo|las|los) quiero bajar',
  '(?:mapa|ruta|linea|flecha|map|route|rota) (?:(?:esta|estaba) )?(?:haciendo|hace|hacia|fazendo) zig ?(?:ue ?)?zag(?:ue)?',
].join('|')})\\b`, 'g');

const A_PERSON = 'conductora?|chofer(?:a|es)?|chofe|(?:bici|moto)?taxista|motorista|triciclero|cochero|botero|senora?|hombre|mujer|tip[oa](?! de)|muchach[oa]|ella|driver|man|guy|woman|dude|he|she|they|homem|mulher|moco|rapaz|o cara|senhora?|ele|ela';
const A_CAR = 'carro|auto|moto|triciclo|taxi|bicitaxi|maquina|almendron|coche|vehiculo|car|cab|bike|motorbike|motorcycle|tricycle|vehicle|veiculo';
/** The driver OF the tricycle is drunk, and it is not the tricycle that is taken; or goes BY the road in a zigzag. */
const OF_THE_RIDE = new RegExp(`(?:\\b(?:${A_PERSON}|maneja|conduce|lleva|manejando|conduciendo) (?:del?|de la|de este|de mi|de un|el|la|este|mi|un)|\\bpor (?:toda )?(?:la|el)) $`);

/**
 * "It does not stop", in every way they say it. It is also said of the rain and of an app, and "no para" is "not for"
 * too. Who does not stop decides: when it is a person or a car it is danger, whatever else the sentence says.
 */
const NO_STOP = new RegExp(`\\b(?:${[
  '(?:no|tampoco) (?:se |me |nos )?(?:paran?|detienen?|frenan?)|no (?:se |me |nos )?(?:quieren?|va a|puede) (?:parar|detener|frenar)\\w*|(?:sigue|va|maneja|conduce) sin (?:parar|detenerse|frenar)|se niega a (?:parar|detener|frenar|abrir)\\w*|no (?:me |nos |se )?quiere abrir(?:me|nos)?',
  '(?:won ?t|wouldn ?t|will not|doesn ?t|does not|don ?t|isn ?t|is not|s not|can ?t|cannot|can not|never|refus\\w+ to|not) (?:want to )?(?:stop(?:s|ping)?|pull(?:ing)? over|slow(?:ing)? down|brak(?:e|ing))',
  'nao (?:para|freia|encosta|esta parando)|nao (?:quer|vai|pode|consegue) (?:parar|frear|encostar)|(?:continua|segue|vai) sem parar|se (?:recusa|nega) a (?:parar|frear|encostar|abrir)|nao quer abrir',
].join('|')})\\b`, 'g');
const TOPIC = new RegExp(`\\b(?:(${A_PERSON})|(${A_CAR})|(${[
  'lluvia|llueve|llover|lloviendo|aguacero|tormenta|temporal|agua|viento|chuva|chove|chover|chovendo|rain\\w*|storm|pouring|trafico|transito|traffic|esto|isso|this|dolor|dor|pain',
  'app|aplicacion|aplicativo|pagina|mapa|web|telefono|celular|movil|telefone|phone|pantalla|tela|screen|page|website|map|avisos?|notific\\w*|mensaj\\w*|mensag\\w*|messages?|llamadas?|correos?|emails?|calls?',
  'sonido|ruido|alarma|musica|radio|barulho|noise|sound|music|alarm|suena|sonando|cargando|loading|ringing',
].join('|')})|(fotos?|archivo|recibo|enlace|link|chat|camara|tienda|negocio))\\b`, 'g');
/** They want to get off, or asked to stop. */
const LET_ME_OFF = /\b(?:bajarme|bajarnos|(?:me|nos) dejen? (?:bajar|salir)|dejen?(?:me|nos) (?:bajar|salir)|que (?:pare|parara|frene|se detenga|se detuviera)(?! (?:de|la|el) l)|(?:him|her|driver) to stop|para (?:ele |ela |o motorista )?parar(?! de)|(?:quiero|quisiera|necesito|queremos) (?:\w+ )?(?:bajar|salir)(?! (?:la|el|un|una|mi) )|(?:get|let) (?:me |us )?(?:out|off)|(?:want|need) (?:out|to leave)|(?:quero|queremos|preciso|deix\w+(?: eu)?) (?:descer|sair))\b/;
/** And nobody listens: "le pedí que parara y no me hace caso", "I told him to stop and he won't". */
const IGNORES = new RegExp(`\\b(?:${[
  'no (?:me |nos )?(?:hacen? caso|escuchan?|quieren? escuchar)|(?:me|nos) ignoran?|ni caso|como si nada|(?:y|pero) (?:el |ella |este |el chofer |el conductor )?sigue(?! \\w)|sigue (?:de largo|adelante|manejando|conduciendo|acelerando|corriendo|igual(?! de))',
  '(?:he|she|they|driver|man|guy) (?:just |still )?(?:won ?t|will not|refuses|doesn ?t|does not)(?! \\w)|(?:won ?t|doesn ?t|not|isn ?t) listen(?:ing)?|ignor(?:es|ing) (?:me|us)|(?:keeps?|kept) (?:going|driving)',
  'nao (?:me |nos )?(?:escuta|ouve|da ouvidos|obedece)|(?:e|mas) (?:ele |ela |o motorista )?(?:continua|segue)(?! \\w)|(?:continua|segue) (?:dirigindo|em frente|acelerando)',
].join('|')})\\b`, 'g');
/** An app, a button or an account: it is not the ride that they want to get out of, nor who ignores them. */
const AN_APP = 'app|aplicacion|aplicativo|pagina|page|web|mapa|map|boton|botao|button|pantalla|tela|screen|cuenta|conta|account|sesion|sessao|chat|conversacion|soporte|support|suporte|telefono|phone|gps';
const OUT_OF_THE_APP = new RegExp(`\\b(?:salir|sair|out|leave|bajar|descer) (?:(?:de|da|do|of) )?(?:(?:la|el|mi|esta|este|a|o|the|this|my) )?(?:${AN_APP})\\b`);
const THE_APP = new RegExp(`\\b(?:${AN_APP})(?: (?:ya|aun|todavia|tampoco|just|still|ainda))? $`);

function isIgnored(said: string): boolean {
  if (!LET_ME_OFF.test(said) || OUT_OF_THE_APP.test(said)) return false;
  return [...said.matchAll(IGNORES)].some(({ index }) => !THE_APP.test(said.slice(Math.max(0, index - 40), index)));
}

/** They are not with the driver yet: they ask for a car, or wait for it. */
const WAITING = /\b(?:llega|llegan|llego|llegue|llegando|llegar? (?:el|la|mi)|viene|aparec\w+|esper\w+|demor\w+|tarda\w*|cuant\w+|cuesta|precio|busc(?:o|ando)|acept\w+|wait\w*|arriv\w+|comes?|coming|how much|cheg(?:a|ou|ando)|vem|quanto|custa|preco|aceit\w+|(?:quiero|quisiera|necesito|pido|pedi|pedir|pedido|hay|want|need|get|order(?:ed)?|request(?:ed)?|book(?:ed)?|quero|preciso) (?:un|una|otro|otra|el|mi|a|another|my|um|uma|outro|outra|o|meu) )|^\W*(?:un|a|um) /;
const DRIVING = /\b(?:va|sigue|maneja|conduce|corre|(?:me|nos) lleva|llevando(?:me|nos)?|vai|segue|dirige|levando)\b/;
/** "No para de hablar": it is the talking that does not stop. These are against who travels, or are the driving. */
const KEEPS_DOING = /^ (?:de (?:me |nos |se )?(\w+[aei]r)(?:me|te|se|nos|les?|l[oa]s?)*\b|(?!any|noth|during)(\w+ing)\b)/;
const AGAINST_THEM = /^(?:toc|manose|mir(?:ar)?$|grit|insult|molest|acos|segu|beb|aceler|corr|manej|conduc|olh|encar|assedi|dirig|touch|star|yell|scream|shout|follow|harass|bother|grab|speed|driv|drink)/;
const NOT_FOR = /^ (?:mi|mis|mim|ti|tu|tus|su|sus|meu|minha|voce|nosotr[oa]s|hoy|hoje|manana|amanha|nadie|ningun[oa]?(?! (?:lado|lugar|parte|sitio))|(?:las? )?\d+|dos|tres|\w+[aei]r)\b/;
const NOT_FOR_THE = new RegExp(`^ (?:el|la|los|las|un|una|unos|unas|o|a|os|as|um|uma|ella|ele|ela|(?:otr|outr|est|es|ess|aquel)\\w*|${A_CAR})\\b`);
const THE_CAR = new RegExp(`^ (?:el|la|este|mi|o|a) (?:${A_CAR})\\b`);
const THE_DRIVER = new RegExp(`^ (?:el|la|este|mi|o|a|the) (?:${A_PERSON})\\b`);
const SOMEWHERE = /^ (?:en|a|al|por|para|cerca|at|in|for|near|em|na|no|perto)\b(?! (?:ning|nen|any|no |pesar|nada|mas |causa|culpa|(?:la |el |a |the |esta |essa |este )?(?:lluvia|tormenta|agua|chuva|rain|storm)))/;

function doesNotStop(said: string): boolean {
  const wantsOut = LET_ME_OFF.test(said);
  for (const { 0: words, index } of said.matchAll(NO_STOP)) {
    const before = said.slice(Math.max(0, index - 160), index);
    const after = said.slice(index + words.length, index + words.length + 60);
    const topic = [...before.matchAll(TOPIC)].filter((found) => !found[4] || words.endsWith('abrir')).pop();
    // "El no para": an article is never before "no". The subject can have a word after it: "el chofer ya no para".
    const pronoun = /\b(?:el|este|ese|aquel) $/.test(before);
    const ended = topic ? before.slice(topic.index + topic[0].length) : '';
    const right = pronoun || (topic !== undefined && /^ (?:(?:ya|aun|todavia|ahora|nunca|tampoco|just|still|really|ainda|simplesmente) )?$/.test(ended));
    const other = !pronoun && Boolean(topic?.[3] ?? topic?.[4]);
    const human = pronoun || Boolean(topic?.[1]);
    const car = !pronoun && Boolean(topic?.[2]);

    const keeps = KEEPS_DOING.exec(after);
    if (keeps) {
      if (!other && AGAINST_THEM.test(keeps[1] ?? keeps[2] ?? '')) return true;
      continue;
    }
    if (/\bi (?:really |just )?$/.test(before)) continue;
    // "Es para mi, no para mi hermano", and "no se para que sirve": not for, and what for.
    if (words.startsWith('no se para') && !right && /^ (?:que|quien|donde|cual|cuant\w+|cuando)\b/.test(after)) continue;
    if (/ para$/.test(words)) {
      const given = topic !== undefined && /\bpara (?:el|la|un|una|o|a|um|uma|mi|este|esta) $/.test(before.slice(0, topic.index));
      const earlier = / para /.test(before.replace(/\bn[ao]o? (?:se )?para\b/g, ''));
      if ((!right || given) && (NOT_FOR.test(after) || (earlier && NOT_FOR_THE.test(after) && !(THE_CAR.test(after) && DRIVING.test(before))))) continue;
    }
    // Where a car stops, or whether he can stop somewhere, is a question.
    const asks = /(?: puede | va a |pode |vai )|^can/.test(words);
    if (!wantsOut && (car || asks) && (SOMEWHERE.test(after) || (asks && /^ una? /.test(after))) && !/\b(?:semaf|luz|luces|red light|sinal)/.test(after)) continue;
    // Who it is can come after: "no quiere parar el chofer".
    if (human || car || THE_CAR.test(after) || THE_DRIVER.test(after)) return true;
    if (other) {
      // The rain in between: it is said of the rain, unless they want to get off or are already on their way.
      const sentence = /[^.?!]*$/.exec(before)?.[0] ?? '';
      const named = [...sentence.matchAll(TOPIC)].some((found) => found[1] ?? found[2]);
      if (!right && (wantsOut || (named && !WAITING.test(sentence)))) return true;
      continue;
    }
    // Nobody is named: "quiero bajarme y no para", "va rapidisimo y no para aunque le grito".
    if (wantsOut || / (?:quiere|quer) |^se /.test(words)) return true;
    if (/(?:^\W*|, |\b(?:y|e|que|pero|mas|and|but) )$/.test(before)
      && /^(?! \w)|^ (?:aunque|cuando|donde|ni|por mas|y|pero|even|when|where|and|but|mesmo|quando|onde|nem|e|mas)\b/.test(after)) return true;
  }
  return false;
}

export function soundsLikeRiderDanger(question: string): boolean {
  const said = plain(question).replace(ORDINARY, ' ');
  const ride = said.replace(NOT_THE_RIDE, (words, at: number) => (OF_THE_RIDE.test(said.slice(Math.max(0, at - 40), at)) ? words : ' '));
  return soundsLikeDanger(question) || RIDER.test(ride) || doesNotStop(said) || isIgnored(said);
}
