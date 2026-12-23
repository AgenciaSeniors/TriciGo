// What the model wrote, before a driver reads it. A sentence that carries a figure, a deadline, an
// action that did not happen or a claim about the account that the data does not support is refused,
// even if the same number is somewhere in the data: the figures are drawn by code (facts.ts), and
// prices and deadlines live only in the published text that the answer cites.
//
// The rules are per language, because "dos", "ten" and "once" mean different things in each one.
import type { AccountTool, Locale } from './types.ts';

export const MAX_TEXT = 700;

/** What was read of the account in this turn, as the database returned it. */
export type ReadData = Partial<Record<AccountTool, Record<string, unknown>>>;

const strip = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** A whole word or phrase, in text without accents. */
const words = (source: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, 'gu');

// 1. Numbers in words. "un/una/one/um" are also articles, so they are not here.
const NUMBERS: Record<Locale, RegExp> = {
  es: words('dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\\p{L}+|veinte|veinti\\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|\\p{L}*cient[oa]s|quinient[oa]s|mil|miles|millon|millones|cero|doble|triple|mitad|docena|par de'),
  en: words('two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|thousands|million|zero|double|twice|half|dozen|couple of'),
  pt: words('dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|catorze|quatorze|quinze|deze\\p{L}+|dezoito|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|\\p{L}*cent[oa]s|quinhent[oa]s|mil|milhao|milhoes|zero|dobro|triplo|metade|duzia|par de'),
};

// 2. Deadlines and promises of time.
const UNIT = {
  es: '(?:momentos?|momentico|ratos?|ratico|minutos?|horas?|dias?|semanas?|mes|meses|anos?)',
  en: '(?:moments?|minutes?|hours?|days?|weeks?|months?|years?)',
  pt: '(?:momentos?|instantes?|minutos?|horas?|dias?|semanas?|mes|meses|anos?)',
};
const DEADLINES: Record<Locale, RegExp[]> = {
  es: [
    words(`(?:en|dentro de|antes de|despues de|al cabo de|tarda|tardan|demora|demoran|toma|falta|faltan|queda|quedan|esperar)\\s+(?:(?:un|una|unos|unas|pocos|pocas|algunos|algunas|media|menos de|mas de|cuestion de|solo|apenas|varios|varias)\\s+)+${UNIT.es}`),
    words('(?<!(?:la|cada|esta) )manana|hoy mismo|enseguida|en seguida|de inmediato|inmediatamente|en breve|(?<!tan )pronto|a la brevedad|cuanto antes|(?:la )?semana que viene|la proxima semana|(?:el )?mes que viene|el proximo mes|fin de (?:mes|semana|ano)'),
    words('(?:el|este|proximo) (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)'),
  ],
  en: [
    words(`(?:in|within|before|after|takes?|waiting)\\s+(?:(?:a|an|the|few|some|several|about|just|less than|more than|next)\\s+)+${UNIT.en}`),
    words('tomorrow|tonight|(?<!as )soon(?! as)|shortly|right away|immediately|asap|next week|next month|by the end of the (?:day|week|month)'),
    words('(?:on|by|this|next) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)'),
  ],
  pt: [
    words(`(?:em|dentro de|antes de|depois de|demora|leva|falta|faltam|esperar)\\s+(?:(?:um|uma|uns|umas|poucos|poucas|alguns|algumas|meia|menos de|mais de|questao de|so|apenas|varios|varias)\\s+)+${UNIT.pt}`),
    words('amanha|depois de amanha|hoje mesmo|em breve|logo logo|de imediato|imediatamente|o quanto antes|(?:a |na )?semana que vem|(?:na )?proxima semana|(?:no )?mes que vem|fim d[eo] (?:mes|semana|ano)'),
    words('(?:na|nesta|ate) (?:segunda|terca|quarta|quinta|sexta)(?:-feira)?|(?:no|neste|ate) (?:sabado|domingo)'),
  ],
};

// 3. Actions the assistant cannot do and money it cannot promise. With accents: "envié" is not "envíe".
const DONE: Record<Locale, RegExp[]> = {
  es: [
    words('(?:ya )?(?:te |le |lo |la )?(?:abrí|creé|mandé|envié|reporté|solicité|pedí|aprobé|acredité|recargué|devolví|arreglé|cambié|activé|conecté|desbloqueé|cancelé|avisé)'),
    words('(?:ya )?(?:te |le |lo |la )?(?:hemos|he) (?:abierto|creado|mandado|enviado|reportado|solicitado|pedido|aprobado|acreditado|recargado|devuelto|arreglado|cambiado|activado|avisado)'),
    words('(?:te )?(?:devolvimos|acreditamos|reembolsamos|recargamos|aprobamos|devolvieron|acreditaron|reembolsaron)|acabo de|te (?:prometo|garantizo|aseguro)|garantizad[oa]s?|gratis|sin costo|comisión nula'),
    words('tu (?:ticket|reporte|solicitud de revisión) (?:ya )?(?:está abierto|quedó|fue enviad[oa])'),
  ],
  en: [
    words("(?:i|we)(?:'ve| have)? (?:just |already )?(?:opened|created|sent|submitted|filed|reported|requested|approved|credited|refunded|changed|activated|connected|cancell?ed|unblocked)"),
    words("(?:i|we) (?:promise|guarantee)|guaranteed|free of charge|for free|your (?:ticket|report) (?:is open|has been|was) ?(?:opened|created|sent|submitted)?"),
  ],
  pt: [
    words('(?:já )?(?:te |lhe |o |a )?(?:abri|criei|enviei|mandei|solicitei|pedi|aprovei|creditei|devolvi|reembolsei|registrei|mudei|ativei|conectei|avisei)'),
    words('(?:devolvemos|creditamos|reembolsamos|aprovamos|recarregamos)|acabei de|(?:te |eu )?(?:prometo|garanto)|garantid[oa]s?|grátis|de graça|sem custo'),
  ],
};

// 4. Claims about the account: what they say, and the field that has to agree.
type Topic = 'approved' | 'rejected' | 'balance' | 'online' | 'paused';
const CLAIMS: Record<Locale, Array<[Topic, boolean, RegExp]>> = {
  es: [
    ['approved', true, words('(?:estas|esta|quedaste|quedo|fuiste|fue|has sido|ha sido) (?:ya )?aprobad[oa]|te aprobaron|ya puedes (?:trabajar|conectarte|recibir)')],
    ['rejected', true, words('te (?:la |lo )?rechazaron|(?:esta|fue|ha sido|quedo) rechazad[oa]')],
    ['balance', true, words('te alcanza|tu saldo (?:si |ya )?(?:te )?(?:alcanza|cubre|es suficiente)|tienes (?:saldo )?suficiente(?: saldo)?')],
    ['balance', false, words('tu saldo no (?:te )?(?:alcanza|cubre|es suficiente)|tu saldo es insuficiente|te falta saldo|(?:estas|te quedaste) sin saldo')],
    ['online', true, words('(?:estas|sigues|apareces) (?:conectad[oa]|en linea)')],
    ['online', false, words('(?:estas|sigues|apareces) (?:desconectad[oa]|fuera de linea)')],
    ['paused', true, words('(?:estas|sigues) en pausa|tienes una pausa')],
  ],
  en: [
    ['approved', true, words("you(?:'re| are| were| have been) (?:already )?approved|your (?:application|account) (?:is|was|has been) approved|you can (?:already |now )(?:work|go online|get)")],
    ['rejected', true, words("(?:you(?:'re| are| were)|(?:it|application|document|account) (?:is|was|has been)) rejected")],
    ['balance', true, words('you have enough|your balance (?:is enough|covers)')],
    ['balance', false, words("you (?:don't|do not) have enough|your balance (?:isn't|is not|doesn't|does not|won't) (?:enough|cover)|your balance is (?:insufficient|too low)")],
    ['online', true, words("you(?:'re| are) (?:still )?online")],
    ['online', false, words("you(?:'re| are) (?:still )?offline")],
    ['paused', true, words("you(?:'re| are) (?:still )?paused|you have (?:a|an active) pause")],
  ],
  pt: [
    ['approved', true, words('(?:voce|conta|solicitacao) (?:ja )?(?:esta|foi) (?:ja )?aprovad[oa]|voce ja pode (?:trabalhar|ficar|receber)')],
    ['rejected', true, words('(?:esta|foi) (?:recusad|rejeitad)[oa]')],
    ['balance', true, words('voce tem saldo suficiente|seu saldo (?:ja )?(?:e suficiente|cobre|da para)')],
    ['balance', false, words('voce nao tem saldo|seu saldo nao (?:e suficiente|cobre|da para)|seu saldo e insuficiente|voce (?:esta|ficou) sem saldo')],
    ['online', true, words('voce (?:esta|continua) online')],
    ['online', false, words('voce (?:esta|continua) offline')],
    ['paused', true, words('voce (?:esta|continua) em pausa|voce tem uma pausa')],
  ],
};
const NOT: Record<Locale, RegExp> = {
  es: /(?<!\p{L})(?:no|aun no|todavia no|nunca|tampoco|ni)(?:\s+\p{L}+){0,3}\s*$/u,
  en: /(?<!\p{L})(?:not|never|no|n't|don't|aren't|isn't|haven't)(?:\s+\p{L}+){0,3}\s*$/u,
  pt: /(?<!\p{L})(?:nao|ainda nao|nunca|nem)(?:\s+\p{L}+){0,3}\s*$/u,
};
/** "Si estás en línea…", "cuando te aprueben…": an explanation, not a claim. */
const IF: Record<Locale, RegExp> = {
  es: /(?<!\p{L})(?:si|cuando|mientras|salvo|(?:una vez|hasta|para|siempre|antes de|comprueba|revisa|mira|verifica|confirma|asegurate de) que)(?:\s+\p{L}+){0,6}\s*$/u,
  en: /(?<!\p{L})(?:if|when|once|until|while|whether|unless|(?:check|confirm|make sure)(?: that)?)(?:\s+[\p{L}']+){0,6}\s*$/u,
  pt: /(?<!\p{L})(?:se|quando|enquanto|(?:assim|ate|para|sempre|confira|verifique|veja) que)(?:\s+\p{L}+){0,6}\s*$/u,
};
/** Danger is the one case where "now" is an instruction and not a promise. */
const DANGER: Record<Locale, RegExp> = {
  es: words('peligro|emergencia|policia|sos|ambulancia|accidente|lugar seguro'),
  en: words('danger|emergency|police|sos|ambulance|accident|safe place'),
  pt: words('perigo|emergencia|policia|sos|ambulancia|acidente|lugar seguro'),
};

function truth(topic: Topic, read: ReadData): boolean | null {
  const approval = read.mi_aprobacion;
  const balance = read.mi_saldo;
  const trips = read.mis_viajes_y_ofertas;
  const reputation = read.mi_reputacion;
  const blockers = Array.isArray(trips?.blockers) ? (trips.blockers as unknown[]) : null;
  switch (topic) {
    case 'approved':
      return typeof approval?.status === 'string' ? approval.status === 'approved' : null;
    case 'rejected': {
      if (typeof approval?.status !== 'string') return null;
      const vehicle = approval.vehicle as { review?: unknown } | null | undefined;
      return approval.status === 'rejected' || Object.keys((approval.rejected as object) ?? {}).length > 0 || vehicle?.review === 'rejected';
    }
    case 'balance':
      if (typeof balance?.sufficient === 'boolean') return balance.sufficient;
      return blockers && !balance ? !blockers.includes('balance') : null;
    case 'online':
      return typeof trips?.online === 'boolean' ? trips.online : null;
    case 'paused':
      if (typeof reputation?.pauseMinutesLeft === 'number') return reputation.pauseMinutesLeft > 0;
      return blockers ? blockers.includes('paused') : null;
  }
}

export type Refusal =
  | { rule: 'empty' | 'long' | 'link' }
  | { rule: 'number' | 'deadline' | 'done'; found: string }
  | { rule: 'claim'; found: string; read: boolean };

/** The model likes to decorate: that is taken away, not refused. */
export function clean(value: string): string {
  return value
    .normalize('NFC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*|__|[*_`#]/g, '')
    .replace(/^[\s>-]*[-•]\s+/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

const first = (value: string, pattern: RegExp): string | null => {
  pattern.lastIndex = 0;
  return pattern.exec(value)?.[0] ?? null;
};

/** null when a driver can read it. The first thing that is wrong, otherwise. */
export function refuse(value: string, locale: Locale, read: ReadData): Refusal | null {
  if (!value) return { rule: 'empty' };
  if (value.length > MAX_TEXT) return { rule: 'long' };
  // Our own pages, the ones that the published texts name.
  const rest = value.replace(/(?<![\w.@/])(?:www\.)?tricigo\.com(?:\/(?:recargar|support|terms|privacy|refunds|aml|cookies|blog|conductores|wallet\/receipts))?(?![\w/@-])/gi,
    (link) => ' '.repeat(link.length));
  if (/https?:|www\.|@|[\p{L}\d-]+\.(?:com|net|org|cu|ro|info|io|app|me|ly)(?!\p{L})/iu.test(rest)) return { rule: 'link' };

  const digit = /[\p{Nd}\p{No}%$€£]+/u.exec(rest)?.[0];
  if (digit) return { rule: 'number', found: digit };
  // Accents go one for one, so a position in the plain text is the same one in the original.
  const plain = strip(rest);
  const number = first(plain, NUMBERS[locale]);
  if (number) return { rule: 'number', found: number };
  const danger = first(plain, DANGER[locale]) !== null;
  for (const pattern of DEADLINES[locale]) {
    for (const match of plain.matchAll(pattern)) {
      if (danger && /inmediat|immediat|imediat|enseguida|right away/.test(match[0])) continue;
      return { rule: 'deadline', found: match[0] };
    }
  }
  const lower = rest.toLowerCase().replace(/’/g, "'");
  for (const pattern of DONE[locale]) {
    for (const match of lower.matchAll(pattern)) {
      if (isLabel(rest, match.index) || NOT[locale].test(clause(plain, match.index))) continue;
      return { rule: 'done', found: match[0] };
    }
  }
  const claims = plain.replace(/’/g, "'");
  for (const [topic, says, pattern] of CLAIMS[locale]) {
    for (const match of claims.matchAll(pattern)) {
      const before = clause(claims, match.index);
      if (isLabel(rest, match.index) || IF[locale].test(before)) continue;
      const claimed = NOT[locale].test(before) ? !says : says;
      const actual = truth(topic, read);
      if (actual !== claimed) return { rule: 'claim', found: match[0], read: actual !== null };
    }
  }
  return null;
}

/** What comes before a match, in its own clause. */
const clause = (value: string, index: number): string => value.slice(0, index).split(/[.!?¡¿;:,\n]/).at(-1) ?? '';
/** "espera a ver Estás en línea", "toca «Ya lo activé»": the name of something on the screen. */
function isLabel(value: string, index: number): boolean {
  const before = value.slice(0, index);
  return /[«"“']\s*$/.test(before) || (/\p{Lu}/u.test(value[index] ?? '') && /[\p{L},]\s+$/u.test(before));
}

/** What the model is told, in Spanish as the rest of its instructions. */
export function explain(refusal: Refusal): string {
  switch (refusal.rule) {
    case 'empty': return 'La respuesta llegó vacía.';
    case 'long': return `La respuesta es demasiado larga: como mucho ${MAX_TEXT} caracteres, tres o cuatro frases.`;
    case 'link': return 'La respuesta no puede llevar enlaces, correos ni teléfonos.';
    case 'number': return `La frase lleva una cifra («${refusal.found}»). Escríbela sin cifras, ni con números ni con letras, y nombra el dato en "datos" o cita la "fuente".`;
    case 'deadline': return `La frase promete un plazo («${refusal.found}»). No hay plazos: dilo sin tiempo.`;
    case 'done': return `La frase dice que algo ya se hizo o promete algo («${refusal.found}»). Tú no haces nada: ofrécelo en "accion".`;
    case 'claim': return refusal.read
      ? `La frase dice «${refusal.found}» y los datos de la cuenta dicen lo contrario. Corrígela.`
      : `La frase dice «${refusal.found}» y no leíste ese dato en este turno. No lo afirmes.`;
  }
}
