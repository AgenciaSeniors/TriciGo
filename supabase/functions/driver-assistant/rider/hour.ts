// Whether the hour that the model gives is the one that the passenger wrote. Only an hour that is clear is
// compared: "a las 8" can be two, and "antes de las 8" many. What is in doubt stays as the model read it.
// Everything here reads the message in plain words (quote.ts), with the colon of an hour: "a las 8:30 p m".

/** The words of a number, by what they are worth. "Once" is also English, and "at once" is not at eleven. */
const WORDS = new Map<string, number>(['dos two dois duas', 'tres three', 'cuatro four quatro', 'cinco five', 'seis six', 'siete seven sete', 'ocho eight oito', 'nueve nine nove', 'diez ten dez',
  'once eleven onze', 'doce twelve doze'].flatMap((names, index) => names.split(' ').map((name) => [name, index + 2] as const)));
for (const [names, value] of [['quince fifteen quinze', 15], ['veinte twenty vinte', 20], ['veinticinco', 25], ['treinta thirty trinta', 30], ['treintaicinco', 35], ['cuarenta forty quarenta', 40],
  ['cuarentaicinco', 45], ['cincuenta fifty cinquenta', 50]] as const) for (const name of names.split(' ')) WORDS.set(name, value);
const TENS = /\b(veinte|vinte|treinta|trinta|cuarenta|quarenta|cincuenta|cinquenta) [ye] (cinco)\b|\b(twenty|thirty|forty|fifty) (five)\b/g;
/** "Dos niñas", "3 personas": how many go, and not at what time. */
export const COUNTED = '(?:personas?|pessoas?|people|pasajeros?|passageiros?|passengers?|ninas?|nenas|hijas|hermanas|mujeres|senoras|amigas|primas|tias|maletas?|bultos|casas|cuadras|calles|paradas|direcciones|partes|cosas)\\b';
/** One o'clock has the words of an article: it is only an hour where nothing else can be. */
const ONE = new RegExp(`\\bla una\\b(?! ${COUNTED})|\\b(?:una|uma)(?= (?:y media|e meia|y cuarto|menos|de la (?:manana|tarde|noche|madrugada)|d[ao] (?:tarde|manha|noite|madrugada)|[ap] ?m\\b))|\\bone(?= (?:thirty|fifteen|o clock|[ap] ?m|in the|sharp)\\b)|(?<=\\bat )one(?! of)\\b`, 'g');

/** The same message with its numbers in figures: "a las ocho y veinticinco" is "a las 8 y 25". */
export const inFigures = (message: string): string => message
  .replace(TENS, (_all, tens: string, five: string, ten: string, unit: string) => String(WORDS.get(tens ?? ten)! + WORDS.get(five ?? unit)!))
  .replace(ONE, (words) => (words.startsWith('la ') ? 'la 1' : '1'))
  .replace(/(?<!\bat )\bonce\b|\b(?!once\b)\p{L}+/gu, (word) => String(WORDS.get(word) ?? word));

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
/** On which side of the hour: "antes de las 8", "después del mediodía". */
const SIDE = '(?:\\b(?<side>antes|despues|luego|depois|apos|before|after|a partir|from|desde|hasta|ate|until|till) (?:del? |d[ao]s? |ao? )?)?';
const partOf = (words: string) => PARTS.find(([, each]) => new RegExp(`^(?:${each})$`).test(words))?.[0];

const UNIT = '(?:horas?|hours?|hrs?|hs?|o clock)';
/** What makes a street of the number before it: "a las 8, 23 y 12", "at 5, 42nd street", "a las 8, 10 de Octubre". */
const STREET = `(?:(?:st|nd|rd|th|ro|ra)\\b| (?:y|e|and|entre|between|esq\\w*|street|avenue) | de (?!(?:la )?(?:manana|tarde|noche|noite|manha|madrugada)))`;
/** An hour with all it can carry. By itself a number is a street: `lead`, `part`, a colon or "y media" make it an hour. */
const AT = new RegExp(`${SIDE}(?:\\b(?<lead>las|la(?= 1\\b)|as|at|by|around|about|tipo) )?(?<![\\d:])(?<hour>\\d{1,2})(?!\\d|(?:st|nd|rd|th|ro|ra)\\b)(?:(?<colon>:| (?!\\d\\d${STREET})|h)(?<min>[0-5]\\d)(?![\\d:])(?! ${COUNTED}))?(?: ?(?<unit>${UNIT})\\b)?`
  + `(?: [ye] (?<plus>media|meia|cuarto|um quarto|pico|algo|pouco|(?:5|[1-5]\\d)(?! ?[\\d:]))(?: minutos?\\b)?| and (?<half>a half|a quarter)| menos (?<less>cuarto|\\d{1,2}))?(?: (?:en punto|em ponto|sharp))?(?: ?(?<part>${AM_PM}|${ANY_PART}|${AFTER_HOUR})\\b)?(?! ${COUNTED})`, 'g');
/** "At 23 and 12", "at 8 street": a corner. */
const CORNER = /^ (?:(?:y|e|and|entre|between) (?:\d|[b-hj-z]\b)|(?:street|st|avenue|ave|esq\w*)\b)/;
/** "Cuarto para las 9", "20 to 8", "half past 8". */
const BEFORE_OR_PAST = new RegExp(`\\b(?:(?<para>para )?(?:un |a )?(?<count>cuarto|quarter|half|5|10|15|20|25) (?:minutos? |minutes? )?(?<way>para las?|para as|to|till|past|after) )(?<hour>\\d{1,2})\\b(?: (?:en punto|em ponto|sharp))?(?: ?(?<part>${AM_PM}|${ANY_PART})\\b)?`, 'g');
const MIDDAY = new RegExp(`${SIDE}(?<!\\d (?:del?|do|de la|da) )\\b(?:(?<noon>mediodia|medio dia|noon|midday|meio dia)|(?:medianoche|media noche|midnight|meia noite))\\b(?<half> (?:y media|e meia))?`, 'g');
/** "De 5 a 8 de la noche", "entre las 3 y las 5", "from 5 to 8 pm": any hour from one to the other. */
const BETWEEN = new RegExp(['(?:de|from|desde) ', '(?:de|desde) las ', 'das ', '(?:entre|between) ', 'entre las ', 'entre as '].map((start, index) => {
  const again = ['', 'las ', '', '', '(?:las )?', '(?:as )?'][index]!;
  const one = (name: string) => `(?<${name}${index}>\\d{1,2})(?::(?<${name}min${index}>[0-5]\\d))?(?<${name}half${index}> (?:y media|e meia))?(?: ?(?<${name}part${index}>${AM_PM}|${ANY_PART}|${AFTER_HOUR}))?`;
  return `\\b${start}${one('a')} (?:${index < 3 ? 'a|as|to|hasta|ate|until' : 'y|e|and'}) ${again}${one('b')}\\b`;
}).join('|'), 'g');
const IN_A_WHILE = /\b(?:dentro de|en|in|em|daqui a|de aqui a|within) (?:(?<half>media|meia|half an?|half) (?:hora|hour)|(?<count>\d{1,3}|una?|uma?|an?|one) ?(?<unit>horas?|hours?|hrs?|hs?|minutos?|minutes?|mins?)\b(?: (?:y|e|and) (?:(?<more>media|meia|a half)|(?<minutes>\d{1,2})(?: ?min\w*)?)\b)?)/g;
/** Some time apart from an hour: "dos horas después". Any hour can be right. */
const SHIFTED = /\b(?:horas?|minutos?|hours?|minutes?|rato|poco|pouco|bit|while) (?:antes|despues|depois|mas tarde|mas temprano|mais tarde|mais cedo|before|after|earlier|later)\b/;
/** "¿Y más tarde?": not the hour that was said before, and nobody knows which. */
const ANOTHER = /\b(?:mas tarde|mas temprano|mais tarde|mais cedo|earlier|later)\b|^(?:(?:y|e|and|un poco|um pouco|a bit) )*(?:antes|despues|luego|depois|before|after)$/;
/** "¿Y ahora?" takes the place of the hour that was said before. */
export const NOW = /\b(?:ahora|ahorita|agora|now)(?: mismo| mesmo)?\b/g;
/** "Sobre las 8", "8 y pico". */
const ROUGHLY = /\b(?:(?:sobre|hacia|como a|a eso de|alrededor de|cerca de|por volta|la pelas|tipo|around|about|by|umas|unas) (?:das? )?(?:las? |as )?\d|(?:aproximad\w+|aprox|mas o menos|mais ou menos|roughly|approximately)\b|[ye] (?:pico|algo|pouco)\b)/;

interface Named { hour: number; minutes: number; part?: string; side?: string }
/** What one message says about the hour. `waits`: whether `when` is as far from now as it says. */
interface Said { hours: Named[]; ranges: Array<readonly [Named, Named]>; waits: boolean[]; parts: string[]; margin: number; rest: string }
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
  const ranges: Array<readonly [Named, Named]> = [];
  rest = rest.replace(BETWEEN, (all: string, ...found) => {
    const groups = found.at(-1) as Record<string, string | undefined>;
    const index = [0, 1, 2, 3, 4, 5].find((each) => groups[`a${each}`] !== undefined)!;
    const one = (name: string): Named => ({ hour: Number(groups[name + index]), minutes: Number(groups[`${name}min${index}`] ?? 0) + (groups[`${name}half${index}`] ? 30 : 0), part: groups[`${name}part${index}`] });
    const [from, to] = [one('a'), one('b')];
    // "De 23 a 12" and "entre 5 y 7" are streets, unless something says that they are hours.
    if (!/ l?as /.test(all.slice(0, 11)) && !all.startsWith('das ') && !all.includes(':') && !to.part && !from.part) return all;
    ranges.push([from, to]);
    return ' ; ';
  });
  rest = rest.replace(BEFORE_OR_PAST, (...found) => {
    const { para, count, way, hour, part } = found.at(-1) as Record<string, string | undefined>;
    const sign = /^(?:past|after)$/.test(way!) ? 1 : -1;
    // "Somos 5 para las 8" are five people, and "5 para las 8" five minutes: both are good.
    if (/^\d/.test(count!) && way!.startsWith('para')) hours.push({ hour: Number(hour), minutes: 0, part });
    if (!para) hours.push({ hour: Number(hour), minutes: sign * worth(count), part });
    return ' ; ';
  });
  rest = rest.replace(MIDDAY, (...found) => {
    const { side, noon, half } = found.at(-1) as Record<string, string | undefined>;
    hours.push({ hour: noon ? 12 : 0, minutes: half ? 30 : 0, part: noon ? 'pm' : undefined, side });
    return ' ; ';
  });
  rest = rest.replace(AT, (all: string, ...found) => {
    const [offset, whole] = found.slice(-3) as [number, string];
    const { side, lead, hour, colon, min, unit, plus, half, less, part } = found.at(-1) as Record<string, string | undefined>;
    const byHalves = (/^(?:media|meia|cuarto|um quarto)$/.test(plus ?? '') || less === 'cuarto') && !unit;
    // "At 23 and 12" and "23 y 12" are corners; "20 h" is an hour, and "2 h" how long something takes.
    const clear = lead !== undefined || part !== undefined || colon === ':' || (colon === 'h' && min !== undefined) || byHalves
      || (Number(hour) > 12 && Number(hour) < 24 && /^(?:h|hs|hrs?)$/.test(unit ?? ''));
    const corner = (lead === undefined && Number(hour) > 12 && /^\d/.test(plus ?? '')) || (!/^(?:las?|as)$/.test(lead ?? 'las') && CORNER.test(whole.slice(offset + all.length)));
    // "Vamos las dos" are two women, and "a las dos" an hour.
    const women = lead === 'las' && /^[2-5]$/.test(hour!) && all.endsWith(`las ${hour}`) && !/\b(?:a|para|sobre|tipo|hacia|de|desde|hasta|entre|y|o|son|como) $/.test(whole.slice(0, offset + all.length - 5));
    if (!clear || corner || women) return all;
    hours.push({ hour: Number(hour), minutes: Number(min ?? 0) + worth(plus) + worth(half) - worth(less), part, side });
    return ' ; ';
  });
  // "Mañana por la noche, a las 8": the part of the day that is said apart goes with the hour that has none.
  const parts = [...new Set([...rest.matchAll(new RegExp(`\\b(?:${ANY_PART})\\b`, 'g'))].map(([words]) => words))];
  const loose = [...new Set(parts.map(partOf))].length === 1 ? parts[0] : undefined;
  return {
    hours: hours.map((each) => ({ ...each, part: each.part ?? loose })), ranges: ranges.map(([from, to]) => [from, { ...to, part: to.part ?? loose }] as const),
    waits, parts, margin: ROUGHLY.test(message) ? HOUR : 0, rest,
  };
}

const names = ({ hours, ranges, waits }: Said): boolean => hours.length + ranges.length + waits.length > 0;
const isIn = (at: number, window: Window): boolean => {
  const [, , from, to] = window === 'pm' ? ['', '', 12 * HOUR, DAY] as const : PARTS.find(([part]) => part === window)!;
  return (at >= from && at < to) || at + DAY < to;
};
/** The parts of the day that a message speaks of: "las 8 de la noche" is also said of "mejor a las 9". */
const windows = ({ hours, ranges, parts }: Said): Window[] => [...hours, ...ranges.map(([, to]) => to)].map(({ part }) => part).concat(parts).flatMap((part): Window[] => {
  if (part === undefined || /dia$/.test(part)) return [];
  const short = part.replace(' ', '');
  return [short === 'pm' ? 'pm' : short === 'am' ? 'morning' : partOf(part) ?? 'night'];
});

/** Whether `when` is one of the hours that were said. `within`: the part of the day that another message named; `strict` when it came after the hour. */
function agrees({ hours, ranges, waits, parts, margin }: Said, when: string, within: readonly Window[], strict: boolean): boolean {
  const at = clock(when);
  const answers = [...waits];
  const which = (hour: number, minutes: number, part: string | undefined): number[] => {
    const all = readings(hour, minutes, part);
    const kept = part === undefined && within.length ? all.filter((each) => within.some((window) => isIn(each, window))) : all;
    return kept.length || strict ? kept : all;
  };
  for (const { hour, minutes, part, side } of hours) {
    const named = which(hour, minutes, part);
    // "Después de las 6" is any hour that is left of that day, and "antes" any that came before.
    const fits = (each: number): boolean => {
      if (side === undefined) return Math.min(Math.abs(each - at), DAY - Math.abs(each - at)) <= margin;
      return /^(?:antes|before|hasta|ate|until|till)$/.test(side) ? at <= (each || DAY) && (each || DAY) - at <= DAY / 2 : at >= each;
    };
    if (named.length || strict) answers.push(named.some(fits));
  }
  for (const [from, to] of ranges) {
    // "De 11 a 1 de la tarde" begins in the morning: of the two that the first can be, the one that is near.
    const ends = which(to.hour, to.minutes, to.part);
    answers.push(readings(from.hour, from.minutes, from.part).some((start) => ends.some((end) => (from.part !== undefined || (end - start + DAY) % DAY < DAY / 2) && (at - start + DAY) % DAY <= (end - start + DAY) % DAY)));
  }
  // Without an hour, the part of the day is all there is to compare: "mañana por la noche" is not at five in the morning.
  if (!answers.length) answers.push(...parts.map((words) => isIn(at, partOf(words)!)));
  return !answers.length || answers.includes(true);
}

/** What is left of a message without its hours. */
export const withoutHours = (message: string): string => read(message, '', false, () => '').rest;
/** "En dos horas" or "¿y ahora?": it also takes the place of the day that was said before. */
export const isFromNow = (message: string): boolean => inFigures(message).search(IN_A_WHILE) >= 0 || message.search(NOW) >= 0;

/** `messages`: what they wrote, in figures and the last one at the end; from `latest` on they are of now. The last one that names an hour
 *  decides, and what it does not say stays as it was: after "a las 8 de la noche", "mejor a las 9" is also at night. */
export function isTheHour(when: string, messages: readonly string[], latest: number, inCuba: (at: number) => string): boolean {
  let said: Said | undefined;
  let within: Window[] = [];
  let strict = false;
  // Any hour is good, or none is: "una hora antes de las 8", and "¿y más tarde?" after another one.
  let any: boolean | undefined;
  for (const [index, message] of messages.entries()) {
    // "Mejor 9", after an hour, is another hour, and "mejor tres horas" is from now.
    const whole = !said || !names(said) ? message : message.replace(/^(?:(?:y|e|o|ou|or|and|a|para|for|to) )*(?=\d{1,2}$)/, 'at ')
      .replace(/^(?=\d{1,3} (?:horas?|hours?|minutos?|minutes?)$)/, 'en ');
    const now = read(whole, when, index >= latest, inCuba);
    if (names(now)) {
      const own = windows(now);
      [said, within, strict, any] = [now, own.length || !said ? [] : [...within, ...windows(said)], false, SHIFTED.test(message) || undefined];
    } else if (now.parts.length) {
      const bare = ({ part: _part, ...each }: Named): Named => each;
      const before = said && names(said) && !said.waits.length ? said : undefined;
      [said, within, strict, any] = [{ ...now, hours: before?.hours.map(bare) ?? [], ranges: before?.ranges.map(([from, to]) => [bare(from), bare(to)] as const) ?? [] }, windows(now), true, undefined];
    } else if (said && (SHIFTED.test(message) || ANOTHER.test(message))) any = false;
    else if (message.search(NOW) >= 0) {
      const soon = when <= inCuba(Date.now() + HOUR / 2 * MINUTE_MS);
      [said, within, strict, any] = [{ ...now, waits: [soon] }, [], false, undefined];
    }
  }
  return any ?? (!said || agrees(said, when, within, strict));
}
