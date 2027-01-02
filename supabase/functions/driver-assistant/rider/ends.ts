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
  'que cual cuant* como cuando donde porque xq pq por pues entonces asi ni si pero se me te le les nos yo usted su tus eso esto muy mas tambien tb ya ahora ahorita hoy ayer anoche manana tarde noche madrugada pasado luego antes despues temprano son sea fuera lugar direccion quier* quisier* prefier* creo dig[oa]* vas van va ir irme irnos iria hazlo olvid* salgo salir salimos ponlo pon pasal[oa] viene proxim* realidad',
  'precio* cuest* costar* salen? saldria valen? viaje* carrera* servicio* motos? motor triciclo* carros? autos? taxi* confort comfort bici* mensajeria envio ida ok okey bueno bien dale porfa porfavor favor listo hola buen[oa]s mism[oa] total algo ta gracias jaj* lol oye oiga mira asere hermano mano amor bro otr[oa]s?',
  'i we are you it its thats this was be but so then or if how what much* about also now yesterday today tomorrow tonight morning afternoon evening night later before after maybe want* like prefer meant mean said think go going gonna anymore price* costs? fare* ride rides trip* motorbike* motorcycle* cars? tricycle* bike* please pls hi hello hey yes yeah just only for by of on other another thank*',
  'quant* quando onde entao tambem mais agora hoje ontem amanha noite depois quer* prefiro acho vai preco* custa* sai viage* corrida carona ou eu voce* isso oi bom boa sim pode podem obrigad* valeu beleza hein',
);
/** What they ask or tell besides the trip. In a message with one of these, a place has a mark before it. */
export const BESIDES = oneOf(
  'pued* podr* tengo tiene[sn]? tenemos hay habra hace hacen llev* traigo cabe[nm]* somos soy seremos estan estaba demor* tarda* dura duran falta* acepta* permit* cobr[oa]* paga* pago incluy* lluev* llov* lluvia aguacero parece recomiend* sabe* necesit* espera esperar* esperen apur* urgen* prisa tranquilo',
  'llam* avis* confirm* reserv* pid* pedir* pens* mand* dame dime quien* nadie tod[oa]s? nada tan tanto* poco sol[oa]s? digamos primero car[oa]s? caris* lejos cerca barat* rapid* lento segur[oa] comod* llegar* buscar* ver trabajar viajar cancelar hacer usar disponible* posible descuento* cupon* codigo promo* oferta recargo propina cambio',
  'efectivo tarjeta* transfer* saldo billetera tricicoin* dinero fula* peso* cup usd mlc dolar* euro* persona* pasajer* gente nino* nina* bebe* chofer* conductor* perrit* gat* mascota* maleta* equipaje mochila* cajas? bulto* compras paquete* mama papa abuel* ti[oa] herman* novi[oa] espos[oa] hij* mujer amig* familia',
  'pie tiempo veces vez rato momento minut* hora* dias? semana mes fecha final nombre puerta visita vacaciones fiesta aire asiento* silla* casco* muleta* problema* opcion* pregunta* vehiculo* calor turno cita vuelo tren guagua maquina clase cumple* aniversari*',
  'can could would will should may do does did have had got get there when where who why which they he need* know see tell say let lets take* bring carry pay paying paid cash card charge* discount* coupon* change money dollar* expensive cheap* quick* long far safe* slow late available hurry soon wait* rain* fit* room people person big small lot passenger* kid* child* baby dog* cats? pets? luggage suitcase* bags? seat* driver* great good perfect cool nice sure fine book booking order same one* two time day us them',
  'tenho temos ter posso preciso precisa faz* aceita* leva* levo chov* chuva sou sao fica* muito muita dinheiro cartao troco desconto cupom mala* cachorro crianca* motorista certo pressa chama* chegar tempo mae pai filh* tudo',
);
const MARKS = {
  from: oneOf('desde from origen origem origin pickup recog* recoj* busque*'),
  to: oneOf('a al ao aos ate hasta hacia para pa pal pra pro to rumbo destino destination'),
  /** "La reserva es en el hotel Capri", "voy Guanabo": nobody says which end. */
  at: oneOf('en em na in at voy vamos vou'),
  /** "Con parada en Regla". */
  none: oneOf('con com with sin sem without'),
};
const OF = oneOf('de del da do das dos d');
/** Between the mark and its place. */
const KEEPS = oneOf('el la los las the o os as un una um uma mi mis my tu meu minha nuestr* noss* our esta este ese esa lo buena y e and parada* stop* es era seria sera is');
const BACK = oneOf('vuelta vuelto vuelv* volver* regres* volta* vira* back return* reves contrario around round switch* swap* inviert* invert*');
const isUnknown = (word = ''): boolean => !/^(?:.?|\d+)$/.test(word) && ![AROUND, BESIDES, KEEPS, OF, BACK, ...Object.values(MARKS)].some((each) => each.test(word));
/** The saved places. */
const OWN = oneOf('casa home house trabajo trabalho work oficina office job');
/** "No no", "eso no": nobody says what was wrong. */
export const ONLY_NO = /^(?:(?:no|me|nao|not|nope?|na|asi|eso|esa|ese|esta|isso|esse|that|thats|this|it|is|es|e|era|ahi|alli|alla|ya|right|correcto|y|pero|but|mas|;) ?)*$/;

export const HERE = '_me';
/** The same place always in the same words, and a corner in one. "From there" is another place. */
export const inWords = (message: string): string[] => sound(message.replace(/\b(?:a|para|pal?|to|ate|pr[ao]|hasta|desde|from|de) +(?=;)/g, '')
  // "Estoy en Regla", "pick me up at Regla", "salgo de Regla".
  .replace(/\b(?:e?s?to[yu]?|e?s?tamos|i ?m|i am|we ?re|vivo) (?:en|em|no|na|in|at) |\b(?:sal(?:go|ir|iendo|imos)|saindo|saio|partiendo|leaving) (?:del?|d[aeo]s?|from) |\bpick \w+ up /g, 'desde ')
  // "Para pagar", "a buscar": what they do.
  .replace(/\b(?:a|para|pa|pra) (?!\w*(?:bar|mar|zar|livar|(?:pi|mo|ta)nar)\b|ter[cs]er|primer|vol[vt]|regres|vir)(?:[vsd][ea]r|\p{L}{2,}[aei]r(?:me|se|te|nos|l[aeo]s?)?)\b(?:(?<!(?:lleg|entr|viaj|baj|sub)[ai]r) a\b)?/gu, ' pagar')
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
  /** The end of a place that is said in part: "el hotel Capri", after "al hotel Nacional". */
  let like: End | undefined;
  /** The place that is being said: of the model, or another one. */
  let before: Said[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!;
    // "Casa de mi mamá" is not theirs.
    const mentions = values.filter(({ value }) => value.length > 0 && value.every((each, more) => each === words[index + more]) && !(OWN.test(value.join(' ')) && OF.test(words[index + 1] ?? '')));
    const mention = mentions.find(({ end }) => end === role) ?? mentions[0];
    if (KEEPS.test(word) && !mention) continue;
    const isOther = before.length > 0 && !Object.values(last).includes(before.at(-1)!);
    // "Casa de mi mamá", "4 caminos", and "para 4".
    const isPlace = mention || (isOf && isOther) || isUnknown(/^\d$/.test(word) && !before.length ? words[index + 1] : word.replace(/^\d+$/, '_$&'));
    const mark = (['from', 'to', 'at', 'none'] as const).find((each) => MARKS[each].test(word));
    isOf = OF.test(word);
    if (word === '|' || DENIES.test(word)) {
      piece++;
      denied = word === '|' ? '' : word;
      // "Me recogen mejor en Regla" and "voy para / Regla" go on.
      if (!denied) { message++; if (before.length) role = undefined; }
      before = [];
    } else if (isOf) {
      // "De casa", "al de Regla", and "la playa de Guanabo".
      if (before.length ? !isOther : role !== 'to' && role !== 'from') [role, before] = [besides.has(message) ? 'of' : 'from', []];
    } else if (mark && !(mark === 'at' && role && !before.length)) {
      // "Vedado a Regla".
      if (mark === 'to') for (const each of before) if (each.role === 'of' || (!each.role && !besides.has(message))) each.role = 'from';
      [role, before] = [mark, []];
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
    } else if (!isPlace && !mark) {
      if (word === ';') denied = '';
      if (BACK.test(word)) backs.push(message);
      else if (BESIDES.test(word) && !AROUND.test(word)) besides.add(message);
      [role, before] = [undefined, []];
    }
  }
  const doubts = new Set<End>();
  for (const end of ['from', 'to'] as const) {
    const opposite = end === 'from' ? 'to' : 'from';
    const mine = last[end];
    if (!mine) { if (given[end].length) doubts.add(end); continue; }
    const isBack = backs.filter((each) => each > mine.message && !besides.has(each)).length % 2 > 0;
    // Nobody says which end "mejor Guanabo" is: it is where they go that changes the most.
    const isSaid = (each: Said): boolean => (mine.denied && each.message === mine.message) || (!besides.has(each.message) && (corrects[each.message] || messages[each.message]!.filter((word) => !KEEPS.test(word) && !OF.test(word)).length <= SHORT));
    const others = rest.filter((each) => (each.role === 'at' || (!each.role && isSaid(each)) ? 'to' : each.role) === end);
    if ((isBack ? mine.role !== opposite : mine.role === opposite) || others.some((each) => each.piece > mine.piece || (mine.again && each.piece === mine.piece))
      || (mine.denied && (!others.length || others.some((each) => each.message === mine.message)))) doubts.add(end);
  }
  // Nobody says from where, and the app takes where they are: not when they did say.
  const origin = rest.findLast((each) => each.role === 'from');
  if (!given.from.length && origin && !origin.here) doubts.add('from');
  return doubts;
}
