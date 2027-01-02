// Whether a place of the model is still the one of the trip. Nothing here knows the ways to correct one: it knows the
// ordinary words of a passenger, and the place that a message says besides them has to be what the model gives.
import { COUNTED, DENIES } from './hour.ts';

export type End = 'from' | 'to';

/** A word as it sounds: "abana bieja" is Habana Vieja. A letter alone is a street: C is not K. */
const sound = (words: string): string => words.split(' ').map((word) => (word.length < 3 || word.includes('_') ? word : word
  .replace(/(?<!c)h/g, '').replace(/v/g, 'b').replace(/z|c(?=[ei])/g, 's').replace(/qu(?=[ei])|c(?!h)/g, 'k').replace(/ll/g, 'y').replace(/(\p{L})\1+/gu, '$1'))).join(' ');
const oneOf = (...words: string[]): RegExp => new RegExp(`^(?:${sound(words.join(' ')).replaceAll('*', '\\w*').replaceAll(' ', '|')})$`);

/** Around a place: "quiero Guanabo", "¿y Guanabo cuánto es?". */
const AROUND = oneOf(
  'que cual cuant* como cuando donde porque xq pq por pues entonces asi ni si pero se me te le les nos yo usted su tus eso esto muy mas tambien tb ya ahora ahorita hoy ayer anoche manana tarde noche madrugada pasado luego antes despues temprano son fuera lugar punto direccion quier* quisier* prefier* creo dig[oa]* vas van va ir irme irnos iria hazl[oa] olvid* salgo salir salimos ponl[oa] pon pasal[oa] viene proxim* realidad sigue igual grande puntual menor mayor facil simple bonit[oa] tranquila importa* correct[oa] exact[oa] peligros[oa] discret[oa] gratis normal entrada sombra debe complicad[oa] esquina parqueo porq principal atras detras delante alante unos unas',
  'precio* cuest* costar* salen? saldria valen? viaje* carrera* servicio* motos? motor triciclo* carros? autos? taxi* confort comfort bici* mensajeria envio ida ok okey bueno bien dale porfa porfavor favor listo hola buen[oa]s mism[oa] total algo ta gracias jaj* lol oye oiga mira asere hermano mano amor bro otr[oa]s?',
  'i we are you it its that thats this but so then or if how what much* about also now point spot location address yesterday today tomorrow tonight morning afternoon evening night later before after maybe want* like prefer meant mean supposed said think go going gonna anymore price* costs? fare* ride rides trip* motorbike* motorcycle* cars? tricycle* bike* please pls hi hello hey yes yeah just only for by of on other another thank* easy ready earl* fast right correct close comfortable punctual lower higher smooth simple quiet clean clear free important beautiful pretty tricky crowded busy privat* hard difficult must main entrance gate lobby corner parking shade outside inside *able *ible *ous',
  'quant* quando onde ponto entao tambem mais agora hoje ontem amanha noite depois quer* prefiro acho vai preco* custa* sai viage* corrida carona ou eu voce* isso oi bom boa sim pode podem obrigad* valeu beleza hein certa longe perto mesm[oa] pontual corret[oa] exat[oa] perigos[oa] deve local porta portaria estacionamento uns umas',
);
/** What they ask or tell besides the trip. In a message with one of these, a place has a mark before it. */
export const BESIDES = oneOf(
  'pued* podr* tengo tiene[sn]? tenemos tenia tendria haber hay habra hace hacen llev* traigo cabe[nm]* somos soy seremos estan estaba demor* tarda* dura duran falta* acepta* permit* cobr[oa]* paga* pago incluy* lluev* llov* lluvia aguacero parece recomiend* sabe* necesit* deberia debia debio espera esperar* esperen apur* urgen* prisa tranquilo',
  'llam* avis* confirm* reserv* pid* pedir* pens* mand* dame dime quien* nadie tod[oa]s? nada tan tanto* poco sol[oa]s? digamos primero car[oa]s? caris* lejos cerca barat* rapid* lento segur[oa] comod* llegar* buscar* ver trabajar viajar cancelar hacer usar disponible* posible descuento* cupon* codigo promo* oferta recargo propina cambio',
  'efectivo tarjeta* transfer* saldo billetera tricicoin* dinero fula* peso* cup usd mlc dolar* euro* persona* pasajer* gente nino* nina* bebe* chofer* conductor* perrit* gat* mascota* maleta* equipaje mochila* cajas? bulto* compras paquete* mama papa abuel* ti[oa] herman* novi[oa] espos[oa] hij* mujer amig* familia',
  'pie tiempo veces vez rato momento minut* hora* dias? semana mes fecha final nombre puerta visita vacaciones fiesta aire asiento* silla* casco* muleta* problema* opcion* pregunta* vehiculo* calor turno cita vuelo tren guagua maquina clase cumple* aniversari*',
  'can could would will should may do does did have had got get there when where who why which they he need* know see tell say let lets take* bring carry pay paying paid cash card charge* discount* coupon* change money dollar* expensive cheap* quick* long far safe* slow late available hurry soon wait* rain* fit* room people person big small lot passenger* kid* child* baby dog* cats? pets? luggage suitcase* bags? seat* driver* great good perfect cool nice sure fine might door mind mother mom father dad wife husband son daughter friend* book booking order same one* two time day us them',
  'tenho tem temos ter teria tinha posso deveria devia preciso precisa faz* aceita* leva* levo chov* chuva sou sao fica* muito muita dinheiro cartao troco desconto cupom mala* cachorro crianca* motorista certo pressa chama* chegar tempo mae pai filh* tudo',
);
const MARKS = {
  from: oneOf('desde from busque*'),
  to: oneOf('a al ao aos ate hasta hacia para pa pal pra pro to rumbo'),
  /** "La reserva es en el hotel Capri", "voy Guanabo": nobody says which end. */
  at: oneOf('en em na in at voy vamos vou'),
  /** "Con parada en Regla". */
  none: oneOf('con com with sin sem without'),
};
/** An end by its name, or by what they do there: "the pickup", "donde me recogen". */
const NAMES = {
  from: oneOf('origen origem origin pickup recog* recoj* recolha embarque partida start starting collect pegam pegar peguem'),
  to: oneOf('destino destination dropoff end llegada chegada desembarque bajan dejan deixam'),
};
const OF = oneOf('de del da do das dos d');
/** Between the mark and its place. */
const KEEPS = oneOf('el la los las the o os as un una um uma mi mis my tu meu minha nuestr* noss* our esta este ese esa lo buena y and parada* stop*');
/** "The pickup for my mother should be Regla": whatever comes between them, that is the pickup. */
const IS = oneOf('es e era seria sera ser sido sea estar queda quedar* siendo seja fica ficar* sendo is be been being was');
/** "It should be Regla" is "it is Regla". Not "it must be far" or "it will be fun": those are about the ride. */
const MODALS = 'should|ought|needs?|has|had|have|supposed|to|deberia|tiene|tendria|tenia|que|deveria|tem|teria|tinha|de|precisa';
/** "Change the pickup to Regla", and not "change the pickup, I go to Regla". */
const CHANGES = oneOf('cambi* mud* mov* pon* chang* switch* set make put troc* hazl[oa]');
const GOES = oneOf('voy vamos vou ir go take llev* lev*');
const BACK = oneOf('vuelta vuelto vuelv* volver* regres* volta* vira* back return* reves contrario around round switch* swap* inviert* invert*');
const isUnknown = (word = ''): boolean => !/^(?:.?|\d+)$/.test(word) && ![AROUND, BESIDES, KEEPS, IS, OF, BACK, ...Object.values(MARKS), ...Object.values(NAMES)].some((each) => each.test(word));
/** The saved places. */
const OWN = oneOf('casa home house trabajo trabalho work oficina office job');
/** "No no", "eso no": nobody says what was wrong. */
export const ONLY_NO = /^(?:(?:no|me|nao|not|nope?|na|asi|eso|esa|ese|esta|isso|esse|that|thats|this|it|is|es|e|era|ahi|alli|alla|ya|right|correcto|y|pero|but|mas|;) ?)*$/;

export const HERE = '_me';
/** The same place always in the same words, and a corner in one. "From there" is another place. */
export const inWords = (message: string): string[] => sound(message.replace(/\b(?:a|para|pal?|to|ate|pr[ao]|hasta|desde|from|de) +(?=;)/g, '')
  .replace(/\b(pick|drop)(?:ed|ped|ing)? (up|off)\b/g, '$1$2').replace(/^(is|was|should|would|could)n t (?=(?:the|my|it|that)\b)/, '$1 ').replace(/\b(is|was|should|would|could|must)n t\b/g, '$1 not')
  .replace(new RegExp(`^((?:(?:no|nao|but|pero|mas|it|that|this|eso|esto|isso|and|y|e|i think|creo|acho) )*)(?:(?:${MODALS}) )+(?=(?:be|ser|estar|quedar|ficar)\\b)`), '$1')
  .replace(/\b(?:(?:final|last) stop|ultima parada|parada final)\b/g, 'destination').replace(/\b(?:al|no|in the|at the) (?:final|end)\b(?! (?:de|do|da|del|of)\b)/g, '')
  .replace(/\b(?:(?:lugar|sitio|place|local) (?:(?:para |pra )?(?:a?donde|onde|where|que|q|that) )?|(?:a?donde|onde|where) )(?:yo |eu |i |we )?(?:are |re )?(?:voy|vamos|vou|go|going)\b(?! a\b)/g, 'dropoff')
  // "Near Regla" is Regla.
  .replace(/\b(?:(?:la |the )?(?:esquina|corner)|cerca|perto|close|next|al lado|ao lado|in front|(?:en )?(?<!(?:segundo|tercer) )frente|across) (?:del?|d[aeo]s?|to|of|from|al?)\b/g, '')
  // "Estoy en Regla", "pick me up at Regla", "salgo de Regla".
  .replace(/\b(?:e?s?to[yu]?|e?s?tamos|i ?m|i am|we ?re|vivo) (?:en|em|no|na|in|at) |\b(?:sal(?:go|ir|iendo|imos)|saindo|sair|saio|partiendo|leaving) (?:del?|d[aeo]s?|from) |\bpick \w+ up /g, 'desde ')
  // "Para pagar", "a buscar": what they do.
  .replace(/\b(?!a ser\b)(?:a|para|pa|pra) (?!\w*(?:bar|mar|zar|livar|(?:pi|mo|ta)nar)\b|ter[cs]er|primer|vol[vt]|regres|vir)(?:[vsd][ea]r|\p{L}{2,}[aei]r(?:me|se|te|nos|l[aeo]s?)?)\b(?:(?<!(?:lleg|entr|viaj|baj|sub)[ai]r) a\b)?/gu, ' pagar')
  .replace(/\b(?:de|desde|from) (?:ahi|alli|alla|there)\b|\bdali\b/g, 'desde _ahi')
  .replace(/\b(?:de|desde|from) (?:aqui|aca|here)\b|\bdaqui\b|\b(?:de(?:sde)? )?(?:donde estoy|onde estou|where i am)\b|\b(?:(?:de|desde|from|da) )?(?:(?:mi|tu|su|my|your|minha|sua|current) )+(?:ubicacion|posicion|location|localizacao)(?: a[ct]+ual)?\b/g, `desde ${HERE}`)
  .replace(/\b(?:donde|onde) (?=mi |minha )/g, 'casa de ').replace(/\b(?:destino|destination|orige[nm]|origin|pickup)$/, '$& _otro')
  .replace(/\b(?:jose marti )?(?:international )?(?:aeropuerto|airport|aeroporto)\b(?: internacional)?(?: jose marti)?(?: de la habana)?(?! (?:de|del|of|in|en|em|do|da) )/g, '_airport')
  .replace(/^(?=.*\b(?:the|is|its|i|we|my|have|and|for|thats?|this|it|you|from)\b).*/, (english) => english.replace(/\ban? (?!las? |los |el |mi )/g, ''))
  .replace(/\bida [ye] (?:de )?(?:vuelta|volta|regreso)\b/g, 'ida').replace(new RegExp(`\\b\\d+ ${COUNTED}`, 'g'), ' ; ')
  .replace(/\b(\d\w{0,3}|[a-z]) (?:y|e|and|entre|between|esq\w*) (\d\w{0,3}|[a-z])\b/g, (all, one: string, other: string) => (/\d/.test(one + other) ? `${one}_${other}` : all))).split(/ +/).filter(Boolean);

/** The words of a message that says little else than a place. One that `corrects` has no limit. */
const SHORT = 3;
/** `role`: "of" is from there only if "a" comes next, and empty is a word by itself. `again`: not the first time. */
interface Said { piece: number; message: number; role?: End | 'at' | 'of' | 'none'; denied: boolean; again?: boolean; here?: boolean }

/** The ends to ask for. `messages`: what they wrote, without its times. `given`: the places of the model. */
export function inDoubt(messages: ReadonlyArray<readonly string[]>, given: Readonly<Record<End, readonly string[]>>, corrects: readonly boolean[]): Set<End> {
  const words = messages.flatMap((each) => ['|', ...each]);
  const values = (['from', 'to'] as const).map((end) => ({ end, value: given[end] })).sort((a, b) => b.value.length - a.value.length);
  const last: Partial<Record<End, Said>> = {};
  const rest: Said[] = [];
  const backs: number[] = [];
  /** The messages with something of BESIDES. */
  const besides = new Set<number>();
  let [piece, message, denied, isOf] = [0, -1, '', false];
  let role: Said['role'];
  /** The end that they named and have not said yet, and whether they want it changed. */
  let subject: End | undefined;
  let moves = false;
  /** "The pickup is": its place comes now. */
  let isNext = false;
  /** The end of a place that is said in part: "el hotel Capri", after "al hotel Nacional". */
  let like: End | undefined;
  /** The place that is being said: of the model, or another one. */
  let before: Said[] = [];
  const isNamed = (): boolean => before.some((each) => each.role === subject && !each.denied);
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    // "Casa de mi mamá" is not theirs.
    const mentions = values.filter(({ value }) => value.length > 0 && value.every((each, more) => each === words[index + more]) && !(OWN.test(value.join(' ')) && OF.test(words[index + 1] ?? '')));
    const mention = mentions.find(({ end }) => end === role) ?? mentions[0];
    if (KEEPS.test(word) && !mention) continue;
    const changes = CHANGES.test(word);
    moves ||= changes;
    if (!mention && (IS.test(word) || (changes && subject))) {
      // "The pickup should not be home, it should be Regla".
      if (subject && !isNamed()) [role, before, isNext] = [subject, [], true];
      // "It has to be quick".
      else if (role === 'to' && !before.length) role = undefined;
      continue;
    }
    const isOther = before.length > 0 && !Object.values(last).includes(before.at(-1)!);
    // "Casa de mi mamá", "4 caminos", and "para 4".
    const isPlace = mention || (isOf && isOther) || isUnknown(/^\d$/.test(word) && !before.length ? words[index + 1] : word.replace(/^\d+$/, '_$&'));
    const named = (['from', 'to'] as const).find((end) => NAMES[end].test(word));
    const mark = named ?? (['from', 'to', 'at', 'none'] as const).find((each) => MARKS[each].test(word));
    if (named || GOES.test(word)) subject = named;
    isOf = OF.test(word);
    if (word === '|' || DENIES.test(word)) {
      piece++;
      denied = word === '|' ? '' : word;
      // "Me recogen mejor en Regla" and "voy para / Regla" go on.
      if (!denied) {
        message++;
        if (before.length) role = undefined;
        // "The pickup should actually be Regla" is one message in two.
        if (before.length || !corrects[message]) [subject, moves, isNext] = [undefined, false, false];
      }
      before = [];
    } else if (isOf) {
      // "De casa", "al de Regla", and "la playa de Guanabo".
      if (before.length ? !isOther : role !== 'to' && role !== 'from') [role, before] = [besides.has(message) ? 'of' : 'from', []];
    } else if (mark && !(mark === 'at' && role && !before.length)) {
      // "Vedado a Regla".
      if (mark === 'to') for (const each of before) if (each.role === 'of' || (!each.role && !besides.has(message))) each.role = 'from';
      // "A origem é a Praça Velha".
      [role, before] = [mark === 'to' && !named && subject && (moves || (isNext && !before.length)) ? subject : mark, []];
    } else if (isPlace && (mention || role !== 'none')) {
      if (!before.length) like = undefined;
      const part = mention ? undefined : values.find(({ value }) => value.length > 1 && value.includes(word))?.end;
      const said: Said = { piece, message, role: role === 'at' || !role ? like ?? role : role, denied: denied !== '', here: word === HERE };
      if (mention) {
        said.again = last[mention.end] !== undefined;
        [last[mention.end], index] = [said, index + mention.value.length - 1];
      } else if (part && (!role || role === 'at' || role === part)) like = part;
      else if (denied !== 'not') rest.push(said);
      before.push(said);
      denied = '';
    } else if (!isPlace && !mark && !(isNext && !before.length && AROUND.test(word))) {
      if (word === ';') denied = '';
      if (BACK.test(word)) backs.push(message);
      else if (BESIDES.test(word) && !AROUND.test(word)) besides.add(message);
      if (isNamed()) subject = undefined;
      [role, before, isNext] = [undefined, [], false];
    }
  }
  const doubts = new Set<End>();
  for (const end of ['from', 'to'] as const) {
    const opposite = end === 'from' ? 'to' : 'from';
    const mine = last[end];
    if (!mine) { if (given[end].length) doubts.add(end); continue; }
    const isBack = backs.filter((each) => each > mine.message && !besides.has(each)).length % 2 > 0;
    // Nobody says which end "mejor Guanabo" is: it is where they go that changes the most.
    const isSaid = (each: Said): boolean => (mine.denied && each.message === mine.message) || (!besides.has(each.message) && (corrects[each.message] || messages[each.message]!.filter((word) => ![KEEPS, IS, OF].some((some) => some.test(word))).length <= SHORT));
    const others = rest.filter((each) => (each.role === 'at' || (!each.role && isSaid(each)) ? 'to' : each.role) === end);
    if ((isBack ? mine.role !== opposite : mine.role === opposite) || others.some((each) => each.piece > mine.piece || (mine.again && each.piece === mine.piece))
      || (mine.denied && (!others.length || others.some((each) => each.message === mine.message)))) doubts.add(end);
  }
  // Nobody says from where, and the app takes where they are: not when they did say.
  const origin = rest.findLast((each) => each.role === 'from');
  if (!given.from.length && origin && !origin.here) doubts.add('from');
  return doubts;
}
