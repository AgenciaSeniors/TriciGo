// From where and to where each message says that the trip goes. It is not where the card takes a place from: the
// model says it, in the words of the passenger. It tells when a later message named another one, or the other way
// round: "¿y a Guanabo?" after "a Regla". When it cannot tell, the app asks.
import { COUNTED } from './hour.ts';

/** What goes after "a", "para" or "to" and is no place: what they do, who goes, in what, with what. */
const NO_PLACE = new RegExp(`^(?:${[
  'ir|llegar|saber|ver|recoger|buscar|llevar|traer|pedir|pagar|viajar|salir|volver|regresar|hacer|dar|estar|ser|preguntar|cambiar|reservar|moverme|moverse|irme|irnos|chegar|pegar|levar|trazer|sair|voltar|fazer',
  'cobrar|costar|demorar|tardar|esperar|parar|pasar|dejar|entregar|mandar|enviar|comprar|comer|dormir|trabajar|montar|subir|bajar|custar|passar|deixar|trabalhar|charge|cost|wait|stop|drop|send|buy|eat|sleep|meet',
  'go|get|know|take|pay|pick|see|be|ask|book|leave|arrive|come|do|have|make|travel|ride|change|schedule',
  'que|quien|quem|donde|onde|cuando|quando|cuanto|quanto|como|cual|what|which|where|when|how|whom?|si|se|if',
  'ti|ella|ellos|ellas|nosotros|nosotras|usted|ustedes|vos|mim|voce|voces|eles|elas|nos|me|you|him|her|them|us|it|eso|esto|isso|isto|that|lo|alguien|alguem|someone|todos?|todas?|all',
  'pie|menos|partir|veces|tiempo|tempo|time|lot|bit|little|favor|cada|ahora|ahorita|agora|now|luego|despues|depois|later|siempre|ya|ida|vuelta|regreso|volta|regresso|back|return|casualidad',
  'motos?|motorinas?|motocicletas?|triciclos?|tricycles?|carros?|autos?|cars?|taxis?|bicis?|bicicletas?|bikes?|motorbikes?|confort|comfort|viajes?|viagem|viagens|trips?|rides?|carreras?|envios?|paquetes?|mensajeria|servicios?|service|servico|tarifas?|fares?|pasajes?|passagem',
  'compras|shopping|visita|paseo|passeio|fiesta|festa|vacaciones|ferias|prisa|pressa|urgencia|emergencia',
  'lluvia|chuva|rain|cup|pesos?|dolares|dollars|euros?|tricicoins?|efectivo|dinheiro|cash|tarjeta|cartao|card|precios?|precos?|prices?|descuentos?|personas?|pessoas?|people|dia|dias|days?|noches?|horas?|hours?|minutos?|minutes?',
].join('|')})\\b`);
const ARTICLES = /^(?:(?:el|la|los|las|the|o|os|as|un|una|um|uma|an?|mis?|my|meus?|minhas?|nuestr[oa]|our|esta|este|esa|ese|essa|esse|this|lo) )+(?!(?:y|e|entre|esq|esquina|and|between) )(?=\S)/;
/** A number by itself is how many go, or an hour; a street has another one, or a name. */
const STREET = /^\d+ ?(?:(?:y|e|and|entre|between|esq\w*) \w|(?:st|nd|rd|th|ra|ta|na)\b|street|avenue|de [a-z])/;
/** "A" is also an article in English and in Portuguese: "is a motorbike", "e a moto". */
const TO = '(?:hasta|hacia|para|pra|pro|rumbo a|to|al|aos?|ate|(?<!\\b(?:is|for|by|on|in|with|as|take|need|want|get|have|be|it|e|se) )a)';
const FROM = '(?:desde|from|(?:saliendo|salgo|salimos|saldria|saindo|saio|partindo) (?:de|del|da|do))';
const HERE = /\b(?:aqui|aca|daqui|here|donde estoy|where i am|onde estou|(?:mi|my|minha) (?:ubicacion|location|localizacao))\b/;
/** "De casa a Regla" and "a Regla desde casa": each one has its side. */
const PAIR = new RegExp(`(?:^|\\s)(?:${FROM}|de|del|da|do|dos|das) (?<from>.+?) ${TO} (?<to>.+)$`);
const PAIR_BACK = new RegExp(`(?:^|\\s)${TO} (?<to>.+?) ${FROM} (?<from>.+)$`);
const ALL_TO = new RegExp(`(?:^|(?<=\\s))${TO} `, 'g');
const ALL_FROM = new RegExp(`(?:^|(?<=\\s))${FROM} |^(?:(?:y|e|and) )?(?:de|del|da|do) `, 'g');
/** "¿Y Guanabo?", "mejor Guanabo": a place, and nobody says which end. */
const NOT_A_NAME = /^(?:a|to|for|en|em|in|on|con|com|with|sin|sem|without|por|by|porque|because|is|es|e|esta|no|nao|not|ok|okay|yes|sim|gracias|thanks?|obrigad[oa]|entonces|entao|then|mas|mais|more|menos|less|please|i|yo|eu|we|he|she|hay|ha|puedo|quiero|voy|vamos|seria|sale|cuesta|custa|vale|tambien|tambem|also|just|only|solo|somos|son|sao|there|will|muchas|muito|bueno|bien|bom|good|great|perfect[oa]?|perfeito|claro|listo|dale|of|de|del|da|do|tan|muy|very|at|un poco|barato|cheaper)\b/;
const BACK = /(?<!\bida y (?:de )?)(?<!\bida e )\b(?:vuelta|regreso|regresar|volver|volta|regresso|voltar|way back|going back|coming back|return)\b|^(?:and )?back$/;

/** A place, without what the time and the articles leave. */
function placeIn(words: string): string | null {
  const name = words.split(';')[0]!.trim().replace(ARTICLES, '');
  if (!name || ARTICLES.test(`${name} x`) || NO_PLACE.test(name) || new RegExp(`^\\d* ?${COUNTED}`).test(name)) return null;
  return /^\d/.test(name) && !STREET.test(name) ? null : name;
}

export interface Ends {
  from: string[];
  to: string[];
  /** From where they are. */
  here: boolean;
  /** A place without its side. */
  loose: string | null;
  /** The other way round of what was said before. */
  back: boolean;
}

/** `message`: in plain words, with ";" where it spoke of time. */
export function endsIn(message: string): Ends {
  const pair = (PAIR.exec(message) ?? PAIR_BACK.exec(message))?.groups;
  const [from, to] = [placeIn(pair?.from ?? ''), placeIn(pair?.to ?? '')];
  const after = (marks: RegExp): string[] => [...message.matchAll(marks)].flatMap((found) => placeIn(message.slice(found.index + found[0].length)) ?? []);
  const named = from && to ? { from: [from], to: [to] } : { from: after(ALL_FROM), to: after(ALL_TO) };
  const rest = message.replace(/^(?:(?:;|y|e|and|o|ou|or|que tal|how about|what about|para)(?: |$))+/, '').split(';')[0]!.trim();
  const loose = !named.from.length && !named.to.length && rest.split(' ').length <= (rest === message ? 3 : 5) && !NOT_A_NAME.test(rest) ? placeIn(rest) : null;
  return { ...named, here: HERE.test(message), loose, back: BACK.test(message) };
}
