// Whether the hour of the model is the one that the passenger wrote. "A las 8" can be two, and the model chooses.
// The messages come in plain words (quote.ts), with the colon of an hour: "a las 8:30 p m".

/** The words of a number, by what they are worth. "Once" is also English, and "at once" is not at eleven. */
const WORDS = new Map<string, number>(['dos two dois duas', 'tres three', 'cuatro four quatro', 'cinco five', 'seis six', 'siete seven sete', 'ocho eight oito', 'nueve nine nove', 'diez ten dez',
  'once eleven onze', 'doce twelve doze'].flatMap((names, index) => names.split(' ').map((name) => [name, index + 2] as const)));
for (const [names, value] of [['quince fifteen quinze', 15], ['veinte twenty vinte', 20], ['veinticinco', 25], ['treinta thirty trinta', 30], ['treintaicinco', 35], ['cuarenta forty quarenta', 40],
  ['cuarentaicinco', 45], ['cincuenta fifty cinquenta', 50]] as const) for (const name of names.split(' ')) WORDS.set(name, value);
const TENS = /\b(veinte|vinte|treinta|trinta|cuarenta|quarenta|cincuenta|cinquenta) [ye] (cinco)\b|\b(twenty|thirty|forty|fifty) (five)\b/g;
/** "Dos niñas", "3 personas": how many go, and not at what time. */
export const COUNTED = '(?:personas?|pessoas?|people|pasajeros?|passageiros?|passengers?|turistas?|ninas?|nenas|hijas|hermanas|mujeres|senoras|amigas|primas|tias|maletas?|bultos|casas|cuadras|calles|paradas|direcciones|partes|cosas|km|kilometros?|cup|pesos|dolares|dollars|euros?|anos|years)\\b';
/** One o'clock has the words of an article: it is only an hour where nothing else can be. */
const ONE = new RegExp(`\\bla una\\b(?! ${COUNTED})|\\b(?:una|uma)(?= (?:y media|e meia|y cuarto|menos|de la (?:manana|tarde|noche|madrugada)|d[ao] (?:tarde|manha|noite|madrugada)|[ap] ?m\\b))|\\bone(?= (?:thirty|fifteen|o clock|[ap] ?m|in the|sharp)\\b)|(?<=\\bat )one(?! of)\\b`, 'g');

/** The same message with its numbers in figures: "a las ocho y veinticinco" is "a las 8 y 25". */
export const inFigures = (message: string): string => message
  .replace(TENS, (_all, tens: string, five: string, ten: string, unit: string) => String(WORDS.get(tens ?? ten)! + WORDS.get(five ?? unit)!))
  .replace(ONE, (words) => (words.startsWith('la ') ? 'la 1' : '1'))
  .replace(/(?<!\bat )\bonce\b|\b(?!once\b)\p{L}+/gu, (word) => String(WORDS.get(word) ?? word));

/** Something in the message is not so. */
export const DENIES = /\b(?:no|nao|not|nope?|dont)\b/;
const HOUR = 60;
const DAY = 24 * HOUR;
const MINUTE_MS = 60_000;
const AM_PM = 'a ?m|p ?m';
/** A part of the day, as it goes after an hour or by itself. "Mañana" alone is tomorrow, and "buenas noches" is a greeting. */
const PARTS: ReadonlyArray<readonly [part: 'morning' | 'afternoon' | 'night' | 'dawn', words: string, from: number, to: number]> = [
  ['dawn', '(?:de|en|por|durante|esta) (?:la )?madrugada|(?:da|na|pela|a) madrugada|before dawn', 0, 7 * HOUR],
  ['morning', '(?:de|en|por|durante) la manana|esta manana|(?:de|da|na|pela|esta) manha|(?:in the|this|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) morning', 4 * HOUR, 13 * HOUR],
  ['afternoon', '(?:de|en|por|a|durante|para|esta) (?:la )?tarde|(?:hoy|manana) tarde|(?:da|na|pela) tarde|(?:in the|this|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) afternoon', 12 * HOUR, 21 * HOUR],
  ['night', '(?:de|en|por|a|durante|para|esta) (?:la )?noche|(?:hoy|manana) noche|(?:de|da|na|pela|a|esta) noite|(?:in the|this|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) evening|(?:at|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) night|tonight', 17 * HOUR, DAY + 5 * HOUR],
];
const ANY_PART = PARTS.map(([, words]) => words).join('|');
/** "Las 12 del día", "las 12 de la medianoche". By themselves they are no hour: "el precio del día". */
const AFTER_HOUR = 'del? (?:medio ?)?dia|do (?:meio )?dia|de la media ?noche|da meia noite|noche|noite';
const partOf = (words: string) => PARTS.find(([, each]) => new RegExp(`^(?:${each})$`).test(words))?.[0];

const UNIT = '(?:horas?|hours?|hrs?|hs?|o clock)';
/** What makes a street of the number before it: "a las 8, 23 y 12", "at 5, 42nd street", "a las 8, 10 de Octubre". */
const STREET = `(?:(?:st|nd|rd|th|ro|ra)\\b| (?:y|e|and|entre|between|esq\\w*|street|avenue) | de (?!(?:la )?(?:manana|tarde|noche|noite|manha|madrugada)))`;
/** An hour with all it can carry. By itself a number is a street: `lead`, `part`, a colon or "y media" make it an hour. */
const AT = new RegExp(`(?:\\b(?<lead>las|la(?= 1\\b)|as|at|by|around|about|tipo) )?(?<![\\d:])(?<hour>\\d{1,2})(?!\\d|(?:st|nd|rd|th|ro|ra)\\b)(?:(?<colon>:| (?!\\d\\d${STREET})|h)(?<min>[0-5]\\d)(?![\\d:])(?! ${COUNTED}))?(?: ?(?<unit>${UNIT})\\b)?`
  + `(?: [ye] (?<plus>media|meia|cuarto|um quarto|pico|algo|pouco|(?:5|[1-5]\\d)(?! ?[\\d:]))(?: minutos?\\b)?| and (?<half>a half|a quarter)| menos (?<less>cuarto|\\d{1,2}))?(?: (?:en punto|em ponto|sharp))?(?: ?(?<part>${AM_PM}|${ANY_PART}|${AFTER_HOUR})\\b)?(?! ${COUNTED})`, 'g');
/** "At 23 and 12", "at 8 street": a corner. */
const CORNER = /^ (?:(?:y|e|and|entre|between) (?:\d|[b-hj-z]\b)|(?:street|st|avenue|ave|esq\w*)\b)/;
/** "Cuarto para las 9", "20 to 8", "half past 8", and "somos 5 para las 8", which are people. */
const BEFORE_OR_PAST = new RegExp(`\\b(?:(?<people>(?:para|somos|for|we are) (?=\\d))?(?:un |a )?(?<count>cuarto|quarter|half|5|10|15|20|25) (?:minutos? |minutes? )?(?<way>para las?|para as|to|till|past|after) )(?<hour>\\d{1,2})\\b(?: (?:en punto|em ponto|sharp))?(?: ?(?<part>${AM_PM}|${ANY_PART})\\b)?`, 'g');
const MIDDAY = new RegExp(`(?<!\\d (?:del?|do|de la|da) )\\b(?:(?<noon>mediodia|medio dia|noon|midday|meio dia)|(?:medianoche|media noche|midnight|meia noite))\\b(?<half> (?:y media|e meia))?`, 'g');
const IN_A_WHILE = /\b(?:dentro de|en|in|em|daqui a|de aqui a|within) (?:(?<half>media|meia|half an?|half) (?:hora|hour)|(?<count>\d{1,3}|una?|uma?|an?|one) ?(?<unit>horas?|hours?|hrs?|hs?|minutos?|minutes?|mins?)\b(?: (?:y|e|and) (?:(?<more>media|meia|a half)|(?<minutes>\d{1,2})(?: ?min\w*)?)\b)?)/g;
/** "¿Y más tarde?", "dos horas antes", "no sé la hora": not the hour that was said, and nobody knows which. */
const ANOTHER = /\b(?:mas tarde|mas temprano|mais tarde|mais cedo|earlier|later)\b|\b(?:horas?|minutos?|hours?|minutes?|rato|poco|pouco|bit|while) (?:antes|despues|depois|before|after)\b|^(?:(?:y|e|and) )*(?:antes|despues|luego|depois|before|after)$|\b(?:no|nao|not|dont|olvid\w*|esquece|forget)\b.* (?:hora|time)\b/;
/** "¿Y ahora?" takes the place of the hour that was said before. */
export const NOW = /\b(?:ahora|ahorita|agora|now|pa(?:ra)? ya|pra ja)(?: mismo| mesmo)?\b/g;
interface Named { hour: number; minutes: number; part?: string }
/** What one message says about the hour. `waits`: whether `when` is as far from now as it says. */
interface Said { hours: Named[]; waits: boolean[]; parts: string[]; rest: string }
type Window = (typeof PARTS)[number][0] | 'pm';

/** The minutes of the day that an hour can be: one when it says which part of the day, and two when it does not. */
function readings(hour: number, minutes: number, part: string | undefined): number[] {
  if (hour > 24) return [];
  const at = (hours: number) => ((hours * HOUR + minutes) % DAY + DAY) % DAY;
  const twelve = hour % 12;
  if (hour > 12 || hour === 0) return [at(hour)];
  switch (part?.replace(' ', '')) {
    case undefined: return [at(twelve), at(twelve + 12)];
    case 'am': return [at(twelve)];
    case 'pm': return [at(twelve + 12)];
  }
  if (/dia$/.test(part!)) return [at(twelve < 6 ? twelve + 12 : twelve)];
  switch (partOf(part!) ?? 'night') {
    case 'dawn': return [at(twelve)];
    case 'morning': return hour === 12 ? [at(0), at(12)] : [at(hour)];
    case 'afternoon': return [at(twelve + 12)];
    // "La 1 de la noche" is after midnight, and "las 8 de la noche" before.
    case 'night': return [at(hour === 12 || (hour < 5 && !/evening/.test(part!)) ? twelve : hour + 12)];
  }
}

const WORTH: Record<string, number> = { media: 30, meia: 30, half: 30, 'a half': 30, cuarto: 15, quarter: 15, 'a quarter': 15, 'um quarto': 15, pico: 0, algo: 0, pouco: 0 };
const worth = (words: string | undefined): number => (words === undefined ? 0 : WORTH[words] ?? Number(words));
const clock = (when: string): number => Number(when.slice(11, 13)) * HOUR + Number(when.slice(14, 16));

function read(message: string, when: string, sentNow: boolean, inCuba: (at: number) => string): Said {
  const waits: boolean[] = [];
  const now = Date.now();
  // "En dos horas" is from when it was written: of an older message nobody knows when that was, only that it is not later.
  let rest = message.replace(IN_A_WHILE, (...found) => {
    const { half, count, unit, more, minutes } = found.at(-1) as Record<string, string | undefined>;
    if (half === undefined && count === undefined) return ' ';
    const inHours = half !== undefined || unit!.startsWith('h');
    const many = half !== undefined ? 30 : (Number(count) || 1) * (inHours ? HOUR : 1) + worth(more) + Number(minutes ?? 0);
    const margin = inHours ? 30 : 15;
    waits.push((!sentNow || when >= inCuba(now + (many - margin) * MINUTE_MS)) && when <= inCuba(now + (many + margin) * MINUTE_MS));
    return ' ; ';
  });
  const hours: Named[] = [];
  rest = rest.replace(BEFORE_OR_PAST, (...found) => {
    const { people, count, way, hour, part } = found.at(-1) as Record<string, string | undefined>;
    hours.push({ hour: Number(hour), minutes: people ? 0 : (/^(?:past|after)$/.test(way!) ? 1 : -1) * worth(count), part });
    return ' ; ';
  });
  rest = rest.replace(MIDDAY, (...found) => {
    const { noon, half } = found.at(-1) as Record<string, string | undefined>;
    hours.push({ hour: noon ? 12 : 0, minutes: half ? 30 : 0, part: noon ? 'pm' : undefined });
    return ' ; ';
  });
  rest = rest.replace(AT, (all: string, ...found) => {
    const [offset, whole] = found.slice(-3) as [number, string];
    const { lead, hour, colon, min, unit, plus, half, less, part } = found.at(-1) as Record<string, string | undefined>;
    const byHalves = (/^(?:media|meia|cuarto|um quarto)$/.test(plus ?? '') || less === 'cuarto') && !unit;
    // "At 23 and 12" and "23 y 12" are corners; "20 h" is an hour, and "2 h" how long something takes.
    const clear = lead !== undefined || part !== undefined || colon === ':' || (colon === 'h' && min !== undefined) || byHalves
      || (Number(hour) > 12 && Number(hour) < 24 && /^(?:h|hs|hrs?)$/.test(unit ?? ''));
    const corner = (lead === undefined && Number(hour) > 12 && /^\d/.test(plus ?? '')) || (!/^(?:las?|as)$/.test(lead ?? 'las') && CORNER.test(whole.slice(offset + all.length)));
    // "Vamos las dos" are two women, and "a las dos" an hour.
    const women = lead === 'las' && /^[2-5]$/.test(hour!) && all.endsWith(`las ${hour}`) && !/\b(?:a|pa(?:ra)?|sobre|tipo|hacia|de|desde|hasta|entre|y|o|son|como) $/.test(whole.slice(0, offset + all.length - 5));
    if (!clear || corner || women) return all;
    hours.push({ hour: Number(hour), minutes: Number(min ?? 0) + worth(plus) + worth(half) - worth(less), part });
    return ' ; ';
  });
  // "Mañana por la noche, a las 8": the part of the day that is said apart goes with the hour that has none.
  const parts = [...new Set([...rest.matchAll(new RegExp(`\\b(?:${ANY_PART})\\b`, 'g'))].map(([words]) => words))];
  const loose = [...new Set(parts.map(partOf))].length === 1 ? parts[0] : undefined;
  return { hours: hours.map((each) => ({ ...each, part: each.part ?? loose })), waits, parts, rest };
}

const names = ({ hours, waits }: Said): boolean => hours.length + waits.length > 0;
const isIn = (at: number, window: Window): boolean => {
  const [, , from, to] = window === 'pm' ? ['', '', 12 * HOUR, DAY] as const : PARTS.find(([part]) => part === window)!;
  return (at >= from && at < to) || at + DAY < to;
};
/** The parts of the day that a message speaks of: "las 8 de la noche" is also said of "mejor a las 9". */
const windows = ({ hours, parts }: Said): Window[] => hours.map(({ part }) => part).concat(parts).flatMap((part): Window[] => {
  if (part === undefined || /dia$/.test(part)) return [];
  const short = part.replace(' ', '');
  return [short === 'pm' ? 'pm' : short === 'am' ? 'morning' : partOf(part) ?? 'night'];
});

/** Whether `when` is the hour that was said: of two, nobody knows which. `within`: the part of the day of another message; `strict`, after the hour. */
function agrees({ hours, waits, parts }: Said, when: string, within: readonly Window[], strict: boolean): boolean {
  const at = clock(when);
  const answers = [...waits];
  for (const { hour, minutes, part } of hours) {
    const all = readings(hour, minutes, part);
    const kept = part === undefined && within.length ? all.filter((each) => within.some((window) => isIn(each, window))) : all;
    const named = kept.length || strict ? kept : all;
    if (named.length || strict) answers.push(named.includes(at));
  }
  // Without an hour, the part of the day is all there is to compare: "mañana por la noche" is not at five in the morning.
  if (!answers.length && parts.length) answers.push(parts.some((words) => isIn(at, partOf(words)!)));
  return answers.every(Boolean);
}

/** What is left of a message without its hours. */
export const withoutHours = (message: string): string => read(message, '', false, () => '').rest;
/** "A las ocho", "por la noche", "más tarde". */
export function namesAnHour(message: string): boolean {
  const said = read(message, '', false, () => '');
  return names(said) || said.parts.length > 0 || ANOTHER.test(message);
}
/** "En dos horas" or "¿y ahora?": also instead of the day that was said before. */
export const isFromNow = (message: string): boolean => inFigures(message).search(IN_A_WHILE) >= 0 || message.search(NOW) >= 0;

/** `messages`: what they wrote, in figures and the last one at the end; from `latest` on they are of now. The last one that names an hour
 *  decides, and what it does not say stays as it was: after "a las 8 de la noche", "mejor a las 9" is also at night. */
export function isTheHour(when: string, messages: readonly string[], latest: number, inCuba: (at: number) => string): boolean {
  let said: Said | undefined;
  let within: Window[] = [];
  let strict = false;
  let isLost = false;
  for (const [index, message] of messages.entries()) {
    // "Mejor 9", after an hour, is another hour, and "mejor tres horas" is from now.
    const whole = !said || !names(said) ? message : message.replace(/^(?:(?:y|e|o|ou|or|and|a|para|for|to) )*(?=\d{1,2}$)/, 'at ')
      .replace(/^(?=\d{1,3} (?:horas?|hours?|minutos?|minutes?)$)/, 'en ');
    const now = read(whole, when, index >= latest, inCuba);
    if (names(now)) {
      const own = windows(now);
      [said, within, strict, isLost] = [now, own.length || !said ? [] : [...within, ...windows(said)], false, ANOTHER.test(message)];
    } else if (now.parts.length) {
      const bare = ({ part: _part, ...each }: Named): Named => each;
      const before = said && names(said) && !said.waits.length ? said : undefined;
      [said, within, strict, isLost] = [{ ...now, hours: before?.hours.map(bare) ?? [] }, windows(now), true, false];
    } else if (said && ANOTHER.test(message)) isLost = true;
    else if (message.search(NOW) >= 0) {
      const soon = when <= inCuba(Date.now() + HOUR / 2 * MINUTE_MS);
      [said, within, strict, isLost] = [{ ...now, waits: [soon] }, [], false, false];
    }
  }
  return !isLost && (!said || agrees(said, when, within, strict));
}
