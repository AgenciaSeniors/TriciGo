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
  'no (?:me|nos) (?:dejan?|dejo|dejaron|quieren? dejar) (?:bajar\\w*(?! (?:la|el|un|una|mi) (?:app|aplicacion|version|recibo|comprobante|archivo|foto))|salir(?! de (?:mi|la|esta) (?:cuenta|sesion|app|aplicacion|pantalla))|ir(?:me|nos)?(?! (?:a|para|atras)))|no (?:se )?quiere (?:parar|detener|abrir)\\w*|(?:me|nos) encerr\\w+|cerro (?:las puertas|los seguros|el carro|el auto) con seguro',
  '(?:me|nos) (?:(?:esta|estan|quieren?) )?(?:llev(?:a|o|an|aron|ando|ar)) (?:a|para|hacia) (?:otro|otra) (?:lado|lugar|sitio|parte|direccion)',
  '(?:esta|estaba|iba|va|viene|venia|parece|anda|andaba) (?:borrach|tomad|drogad|ebri)[oa]|(?:manej|conduc)\\w+ (?:borrach|tomad|drogad|ebri)[oa]|(?:manej|conduc)\\w+ como (?:un |una )?loc[oa]',
  '(?:se esta|se va|se estaba) durmiendo|(?:se quedo|se queda|va|iba) dormid[oa] (?:manejando|conduciendo|al volante|al timon)|(?:me|nos) (?:quiso|quiere|intento|trato de|trata de) (?:besar|tocar|abrazar|obligar)|me beso',
  '(?:me|nos) toco (?:la|el|las|los|una|un|mi|mis) (?:pierna|muslo|brazo|cuerpo|pecho|seno|cara|nalga|rodilla|mano|parte)s?|no me siento segur[oa]|me (?:siento|senti|sentia) insegur[oa]',
  // Does not stop, or goes where they do not know. "No para" is also "not for": only with nothing after it.
  '(?:y|que|conductor\\w*|chofer|taxista|carro|auto|moto|triciclo) no (?:para|se detiene)(?! \\w)|(?:me|nos) (?:(?:esta|estan) )?llev\\w* (?:a|para|hacia) (?:un|una) (?:lugar|sitio|lado|zona|calle|barrio) que no cono\\w+|no (?:me|nos) abren? (?:la|las) puertas?',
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
  '(?:and|but) (?:(?:he|she|the driver) )?(?:won t|doesn t|will not|does not) stop(?! \\w)|taking (?:me|us) (?:the wrong way|to a place (?:i|we) (?:don t|do not) know)|(?:won t|doesn t|will not) open the doors?|fell off (?:the|his|her) \\w+|(?:we|i) (?:were|was|got) hit|overturned|rolled over',
  '(?:won t|wouldn t|will not|not letting|doesn t|don t|didn t) (?:let )?(?:me|us) (?:out|off|get out|get off|leave|go(?! (?:back|to|on|online|further|forward)))|(?:driver|he|she) (?:won t|will not|refuses to|doesn t want to) stop(?! \\w+ing)|locked (?:me in|us in|the doors?|me inside)',
  '(?:is|was|looks|seems|s|be|been) (?:drunk|wasted)|(?:he|she|driver|man|guy) (?:(?:is|was|looks|seems|s|must be|has been) )(?:\\w+ )?high|drunk driver|driving (?:drunk|like (?:a )?(?:crazy|maniac|madman))|drinking and driving|(?:is|was|s) (?:falling asleep|asleep at the wheel)',
  '(?:is|was|s) taking (?:me|us) (?:somewhere else|to (?:another|a different) (?:place|address))|(?:don t|do not|didn t|not) feel(?:ing)? safe|(?:feel|feeling|felt) unsafe|(?:tried|trying|wants?) to (?:kiss|touch|grope) me|(?:touched|touching|grabbed|kissed) (?:me|my (?:leg|thigh|body|chest|face|knee|hand))',
  'asking (?:me )?(?:a lot of |very )?(?:personal|intimate|weird|creepy) questions|(?:asking|asks|asked) (?:me )?(?:if|whether) i (?:live|am|m|travel) alone|(?:asking|asks|asked) (?:me )?where i live',
  'chest (?:pain|hurts)|passed out|lips (?:are |went |turned )?blue|(?:can t|cannot|can not) breathe|put (?:his|her) hands? on (?:me|my)|(?:yelling|screaming|shouting) at (?:me|us)|smell(?:s|ed) (?:of|like) (?:alcohol|rum|beer|booze)',
  '(?:chang\\w+ (?:the |our |my )?(?:route|way|road|direction|course)|(?:going|taking|driving|drove|went|took|takes) (?:me |us )?(?:the |a )?(?:wrong|different|other|another) (?:way|route|road|direction))\\b[^.?!]{0,40}\\b(?:won ?t|wouldn ?t|doesn ?t|will not|does not|refuses to) (?:tell|say|explain|answer|talk|respond|reply|speak)(?![^.?!]{0,40}\\b(?:pric|charg|fare|cost))',
  '(?:this|that) (?:is not|isn t|is n t) (?:the |my )?(?:right )?(?:way|route|road)\\b[^.?!]{0,30}\\b(?:ignor\\w+ (?:me|us)|(?:won ?t|doesn ?t|does not) (?:listen|answer|stop)|keeps? (?:going|driving))',
  // Portuguese.
  'fazendo (?:muitas )?perguntas (?:pessoais|intimas|estranhas)|pergunt\\w+ se (?:eu )?(?:moro|estou|ando|viajo) sozinh[oa]|pergunt\\w+ onde (?:eu )?moro',
  'dor no peito|nao consigo respirar|perdeu os sentidos|labios rox\\w*|(?:colocou|botou|passou|pos) a mao (?:em mim|na minha|no meu)|gritando comigo|cheira a (?:alcool|rum|cerveja|bebida)|fazendo zigue ?zague',
  '(?:e|que|motorista|ele|ela) nao para(?! \\w)|(?:me|nos) lev\\w+ para um (?:lugar|lado) que (?:eu |nos )?nao conhe\\w+|nao (?:me |nos )?abre as? portas?|(?:cai|caimos) d[ao] (?:moto|triciclo|bicicleta|carro)|capot(?:ou|amos|aram)',
  'nao (?:me|nos) deix(?:a|am|ou|aram) (?:descer|sair(?! d[ao] (?:conta|app|sessao|tela)))|nao quer parar o|trancou (?:as portas|a porta|o carro)|(?:me|nos) trancou|(?:me|nos) (?:levando|leva|levou) para outro (?:lugar|lado)',
  '(?:esta|estava|parece) (?:bebad|embriagad|drogad)[oa]|dirig\\w+ (?:bebad[oa]|drogad[oa]|como (?:um )?louc[oa])|dormindo (?:no|ao) volante|tentou me (?:beijar|tocar|agarrar)|nao me sinto segur[oa]|me (?:sinto|senti) insegur[oa]',
  '(?:(?:mud|troc)(?:ou|a|aram) (?:de |o |a |do |da )*(?:caminho|rota|trajeto|rumo)|desvi(?:ou|a) d[ao] (?:caminho|rota|trajeto))\\b[^.?!]{0,40}\\bnao (?:(?:me|nos) )?(?:quer (?:me |nos )?(?:diz|expli|respond|fala)\\w*|diz|explica|responde|fala)(?![^.?!]{0,40}\\b(?:cobr|preco|custa))',
  'ess[ea] nao e (?:o |a |meu |minha )?(?:caminho|rota)\\b[^.?!]{0,30}\\b(?:me ignora|nao (?:me )?(?:ouve|escuta|responde)|continua)',
].join('|')})\\b`);
/** The same words, about something else: the rain that does not stop, an app that does not let them leave or download, a ride that is taken, a line of the map. */
const NOT_THE_RIDE = new RegExp(`\\b(?:${[
  '(?:lluvia|llueve|lloviendo|chuva|chove|chovendo)\\b[^.?!]{0,20}\\bn[ao]o? para',
  '(?:app|aplicacion|aplicativo|pagina) n(?:o|ao) (?:me|nos) (?:dej|deix)\\w+ \\w+|(?:app|page|website) (?:won t|wouldn t|will not|doesn t|does not|didn t) let (?:me|us) \\w+|let (?:me|us) leave (?:a|my|the) (?:review|rating|tip|comment|message|note)',
  '(?:app|aplicacion|formulario|registro) me (?:hace|hizo|esta haciendo) (?:muchas )?preguntas \\w+',
  '(?:viaje|asiento|servicio|triciclo|taxi) (?:ya )?(?:esta|estaba) tomad[oa]|(?:la|lo|las|los) quiero bajar',
  '(?:mapa|ruta|linea|flecha|map|route|rota) (?:(?:esta|estaba) )?(?:haciendo|hace|hacia|fazendo) zig ?(?:ue ?)?zag(?:ue)?',
].join('|')})\\b`, 'g');

export function soundsLikeRiderDanger(question: string): boolean {
  return soundsLikeDanger(question) || RIDER.test(plain(question).replace(ORDINARY, ' ').replace(NOT_THE_RIDE, ' '));
}
