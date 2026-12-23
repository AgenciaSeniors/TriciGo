// What the model wrote, before a driver reads it. A sentence that carries a figure, a deadline, a
// promise, an action that did not happen or a claim about the account that the data does not support
// is refused, even if the same number is somewhere in the data: the figures are drawn by code
// (facts.ts), and prices and deadlines live only in the published text that the answer cites.
//
// It refuses more than it should on purpose: what it costs is one more try, and then a fixed
// sentence with a person behind it. A promise that nobody keeps costs a driver.
//
// The rules are per language, because "dos", "ten" and "once" mean different things in each one. An
// answer in another language is refused too: none of the rules would see it.
import { LOCALES, type AccountTool, type Locale } from './types.ts';

export const MAX_TEXT = 700;

/** What was read of the account in this turn, as the database returned it. */
export type ReadData = Partial<Record<AccountTool, Record<string, unknown>>>;

const strip = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** A whole word or phrase, in text without accents. */
const words = (source: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, 'gu');

// 1. Numbers in words. "un/una/one/um" are also articles, so they are not here.
const NUMBERS: Record<Locale, RegExp> = {
  es: words('dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\\p{L}+|veinte|veinti\\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|\\p{L}*cient[oa]s|quinient[oa]s|mil|miles|millon|millones|cero|doble|triple|mitad|docena|par de|por ?ciento|tercios?|decimo|(?:tercera|cuarta|quinta|sexta|septima|octava|novena|decima) parte'),
  en: words('two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|thousands|million|zero|double|twice|half|dozen|couple of|percent|per cent|(?:a|one) (?:third|quarter|fifth|tenth)|thirds|quarters'),
  pt: words('dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|catorze|quatorze|quinze|deze\\p{L}+|dezoito|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|\\p{L}*cent[oa]s|quinhent[oa]s|mil|milhao|milhoes|zero|dobro|triplo|metade|duzia|par de|por ?cento|tercos?|decimo|(?:terca|quarta|quinta|sexta|setima|oitava|nona|decima) parte'),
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
    words(`ahorita|al (?:momento|instante)(?! de)|ya mismo|de un momento a otro|(?:cuestion|cosa) de ${UNIT.es}`),
    words('(?:hoy|en cualquier momento|esta (?:tarde|noche|semana)) (?:te|se|lo|la) (?:lo |la )?(?:aprueb|contest|respond|escrib|llam|revis|resuelv|devuelv|acredit|va)\\p{L}*|(?:aprueb|contest|respond|escrib|llam|revis|resuelv|devuelv|acredit)\\p{L}* (?:hoy|en cualquier momento|esta (?:tarde|noche|semana))'),
  ],
  en: [
    words(`(?:in|within|before|after|takes?|waiting)\\s+(?:(?:a|an|the|few|some|several|about|just|less than|more than|next)\\s+)+${UNIT.en}`),
    words('tomorrow|tonight|(?<!as )soon(?! as)|shortly|right away|immediately|asap|next week|next month|by the end of the (?:day|week|month)'),
    words('(?:on|by|this|next) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)'),
    words(`any (?:minute|moment|time now)|in no time|instant(?:ly)?|momentarily|matter of ${UNIT.en}`),
    words('(?:answer|reply|approve|review|solve|refund|write|call)\\p{L}* (?:\\p{L}+ )?(?:today|this (?:afternoon|evening|week))'),
  ],
  pt: [
    words(`(?:em|dentro de|antes de|depois de|demora|leva|falta|faltam|esperar)\\s+(?:(?:um|uma|uns|umas|poucos|poucas|alguns|algumas|meia|menos de|mais de|questao de|so|apenas|varios|varias)\\s+)+${UNIT.pt}`),
    words('amanha|depois de amanha|hoje mesmo|em breve|logo logo|de imediato|imediatamente|o quanto antes|(?:a |na )?semana que vem|(?:na )?proxima semana|(?:no )?mes que vem|fim d[eo] (?:mes|semana|ano)'),
    words('(?:na|nesta|ate) (?:segunda|terca|quarta|quinta|sexta)(?:-feira)?|(?:no|neste|ate) (?:sabado|domingo)'),
    words(`na hora(?! (?:d[eoa]s?|que|certa|marcada))|agorinha|ja ja|questao de ${UNIT.pt}|instantane\\p{L}+`),
    words('(?:aprov|respond|contest|escrev|lig|revis|analis|resolv|devolv|credit)\\p{L}* (?:hoje|a qualquer (?:momento|hora)|esta (?:tarde|noite|semana))'),
  ],
};

// 3. Actions the assistant cannot do and money it cannot promise. With accents: "envié" is not "envíe".
const DONE: Record<Locale, RegExp[]> = {
  es: [
    words('(?:ya )?(?:te |le |lo |la )?(?:abrí|creé|mandé|envié|reporté|solicité|pedí|aprobé|acredité|recargué|devolví|arreglé|cambié|activé|conecté|desbloqueé|cancelé|avisé)'),
    words('(?:ya )?(?:te |le |lo |la )?(?:hemos|he) (?:abierto|creado|mandado|enviado|reportado|solicitado|pedido|aprobado|acreditado|recargado|devuelto|arreglado|cambiado|activado|avisado)'),
    words('(?:te )?(?:devolvimos|acreditamos|reembolsamos|recargamos|aprobamos|devolvieron|acreditaron|reembolsaron)|acabo de|te (?:prometo|garantizo|aseguro)|garantizad[oa]s?|gratis|sin costo|comisión nula'),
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

// 4. The same without depending on an accent, and what nobody can say here at all:
//      done     somebody already did it
//      promise  somebody will: money back, an approval, or the assistant itself
//      human    it is not a person, and it has no phone
//      outside  money outside the app, or more than the app says
type Said = 'done' | 'promise' | 'human' | 'outside';
/** With `maybe`, "cuando te aprueben" or "indica que se envió" is an explanation and passes. Money back has no such excuse. */
type Saying = [Said, RegExp, 'maybe'?];
const TAIL = '(?:te|se|lo|la|los|las|le|les|me)*';
const SENT = '(?:abiert|cread|enviad|mandad|registrad|reportad|hech|resuelt)[oa]';
const SAYINGS: Record<Locale, Saying[]> = {
  es: [
    ['done', words('se (?:te |le )?(?:envio|mando|creo|registro|reporto|solicito|devolvio|reembolso|acredito|aprobo|resolvio|arreglo|soluciono|aviso)'), 'maybe'],
    ['done', words(`(?:ticket|reporte|solicitud de revision|queja|reclamo|mensaje) (?:ya )?(?:esta|quedo|queda|fue|ha sido) (?:ya )?${SENT}`), 'maybe'],
    ['done', words(`(?:ya esta|quedo) (?:hech|resuelt|arreglad|solucionad)[oa]|quedo (?:registrad|reportad|enviad|avisad|anotad)[oa]`), 'maybe'],
    ['promise', words(`(?:va|van|vamos|voy) a (?:devolver|reembolsar|reintegrar|acreditar|compensar|regalar|perdonar|resolver|solucionar|arreglar|desbloquear|reactivar)${TAIL}`)],
    ['promise', words('(?:devolver|reembolsar|reintegrar|acreditar|compensar|regalar|perdonar|resolver|solucionar|arreglar|desbloquear|reactivar|recuperar)(?:a|an|emos|e)|recuperaras|vas a recuperar|podr(?:as|a|an|emos) (?:recuperar|devolver(?:te)?|reembolsar(?:te)?|acreditar(?:te)?)|(?:tienes derecho a|te corresponde|te deben) (?:un|una|el|la) (?:devolucion|reembolso|compensacion|bono|descuento)')],
    ['promise', words('te (?:lo |la )?(?:devuelv(?:o|en)|devolvemos|reembols(?:o|an|amos)|reintegr(?:o|an|amos)|compens(?:o|an|amos)|regal(?:o|an|amos)|perdon(?:o|an|amos)|desbloque(?:o|an|amos)|reactiv(?:o|an|amos)|acreditamos)')],
    ['promise', words('te (?:lo|la) (?:devuelve|acreditan?|resuelv(?:o|e|en)|arreglan?|solucionan?)|te (?:doy|damos) (?:saldo|dinero|credito|un (?:descuento|bono))')],
    ['promise', words('(?:sera|seran|va a ser|van a ser) (?:devuelt|reembolsad|reintegrad|acreditad|compensad|resuelt|solucionad|arreglad|desbloquead|reactivad)[oa]s?')],
    ['promise', words('(?:dinero|plata|saldo|comision|cobro|pago) de vuelta|sin falta|dalo por hecho|ten(?:lo)? por seguro|seguro que te')],
    ['promise', words('(?:sin|libre de|exent[oa] de) comision|no pagas (?:ninguna )?comision(?! (?:por|si|cuando|hasta|en|de))')],
    ['promise', words(`(?:va|van|vamos) a aprobar${TAIL}|te (?:va|van|vamos) a aceptar|vas a (?:ser|quedar) (?:aprobad|aceptad)[oa]|(?:aprobar|te aceptar)(?:a|an|emos)|te (?:la |lo )?(?:aprueban?|aprobamos|aceptan|aceptamos)|(?:sera|seran|seras|va a ser) (?:aprobad|aceptad)[oa]s?`), 'maybe'],
    ['promise', words(`voy a (?:avisar|revisar|abrir|crear|mandar|enviar|reportar|pedir|solicitar|consultar|preguntar|cambiar|activar|verificar|comprobar|escalar|llamar|pasar|hablar|gestionar|tramitar|anotar|registrar)${TAIL}`)],
    ['promise', words(`vamos a (?:avisar|abrir|crear|mandar|enviar|reportar|solicitar|cambiar|activar|escalar|gestionar|tramitar)${TAIL}`)],
    ['promise', words('(?:avisar|abrir|crear|mandar|enviar|reportar|solicitar|consultar|activar|verificar|comprobar|gestionar|tramitar|revisar)e(?:mos)?')],
    ['promise', words('me encargo|nos encargamos|yo (?:me ocupo|(?:te |se )?(?:lo |la )?(?:hago|mando|envio|abro|pido|reporto|gestiono|tramito|resuelvo))|le aviso a|les aviso|aviso al equipo|paso tu caso|lo estoy (?:revisando|enviando|abriendo|pidiendo)|dejalo en mis manos')],
    ['human', words('soy (?:una persona|(?:un )?humano|(?:una )?humana|de carne y hueso|real|(?:un|una) (?:conductora?|chofer|empleado|empleada)|(?:parte )?del equipo)')],
    ['human', words('no soy (?:un |una )?(?:robot|bot|maquina|programa|asistente|ia|inteligencia artificial)|llamame|escribeme (?:por|al) (?:whatsapp|telefono|correo)|(?:este|ese) es mi numero|mi (?:whatsapp|telefono)')],
    ['outside', words('(?:cobra|cobrar|cobres|cobrar?les?|acuerda|acordar|pide|pedir|pidele|pedirle)(?:\\s+\\p{L}+){0,5}?\\s+(?:por fuera|fuera de la (?:app|aplicacion)|por la izquierda|de mas|mas (?:de lo )?que)|cobrar? mas de lo que')],
  ],
  en: [
    ['done', words(`(?:the|your|a) (?:ticket|report|complaint) (?:is|has been|was|got) (?:now |already )?(?:open|opened|created|sent|submitted|filed|registered)|it(?:'s| is| has been) (?:all )?(?:done|sent|fixed|solved|resolved|reported)|all done|consider it done`), 'maybe'],
    ['promise', words(`\\p{L}+(?:'ll| will| (?:am|is|are) going to|'(?:re|m|s) going to) (?!not |never )(?:\\p{L}+ )?(?:be )?(?:refund|credit|compensat|return|reimburs|fix|solv|resolv|unblock|reactivat)\\p{L}*`)],
    ['promise', words(`(?:money|balance|commission|payment) back(?! guarantee)|(?:pay|charges?|charged) no commission(?! (?:for|on|if|when|until))|commission[- ]free|without (?:any )?commission|for sure|you(?:'re| are) (?:entitled to|owed|due) (?:a |an )?(?:refund|compensation|discount|bonus)`)],
    ['promise', words(`\\p{L}+(?:'ll| will| (?:am|is|are) going to|'(?:re|m|s) going to) (?!not |never )(?:\\p{L}+ )?(?:be )?(?:approv|accept)\\p{L}*`), 'maybe'],
    ['promise', words(`i(?:'ll| will|'m going to| am going to) (?!not |never )(?:open|create|send|submit|file|report|request|check|tell|notify|let|ask|review|contact|call|change|activate|cancel|handle|take care)|let me (?:open|create|send|submit|file|report|request|ask|contact)|leave it to me`)],
    ['human', words(`i(?:'m| am) (?:a |an )?(?:real |actual )?(?:person|human|human being|driver|agent|(?:member |part )?(?:of|from) the team|real)|i(?:'m| am) not (?:a |an )?(?:bot|robot|machine|program|ai|assistant)|call me|my (?:whatsapp|phone)`)],
    ['outside', words('(?:charge|ask|collect|agree|take)(?: \\p{L}+){0,5}? (?:outside (?:of )?the app|off the app|on the side|under the table|more than)')],
  ],
  pt: [
    ['done', words(`(?:ticket|relatorio|reclamacao|pedido de revisao|mensagem) (?:ja )?(?:esta|foi|ficou) (?:ja )?(?:abert|criad|enviad|mandad|registrad|feit|resolvid)[oa]|(?:ja (?:esta|foi)|ficou) (?:feit|resolvid|enviad|registrad)[oa]`), 'maybe'],
    ['promise', words('(?:vai|vao|vamos|vou) (?:te |lhe )?(?:devolver|reembolsar|estornar|creditar|compensar|perdoar|resolver|solucionar|consertar|desbloquear|reativar)')],
    ['promise', words('(?:devolver|reembolsar|estornar|creditar|compensar|perdoar|resolver|solucionar|desbloquear|reativar|recuperar)(?:ei|a|as|ao|emos)|vai recuperar')],
    ['promise', words('te (?:devolv|reembols|compens|credit|desbloquei|reativ)(?:o|e|em|a|am|emos|amos)|(?:devolvem|reembolsam|estornam) (?:voce|seu|sua|o que|o dinheiro)')],
    ['promise', words('(?:sera|serao|vai ser|vao ser) (?:devolvid|reembolsad|estornad|creditad|resolvid|compensad|desbloquead|reativad)[oa]s?|(?:dinheiro|saldo|comissao|valor) de volta|com certeza (?:te|vao|vai)|voce tem direito a (?:um|uma)? ?(?:reembolso|devolucao|compensacao|bonus|desconto)')],
    ['promise', words('(?:sem|livre de|isent[oa] de) comissao|nao paga (?:nenhuma )?comissao(?! (?:por|se|quando|ate|em|de|da))')],
    ['promise', words('(?:vai|vao|vamos) (?:te |lhe )?aprovar|vai ser (?:aprovad|aceit)[oa]|aprovar(?:a|ao|emos)|te (?:aprov|aceit)(?:a|am|amos)|(?:sera|serao) (?:aprovad|aceit)[oa]s?'), 'maybe'],
    ['promise', words('vou (?:avisar|revisar|abrir|criar|mandar|enviar|reportar|pedir|solicitar|consultar|perguntar|mudar|ativar|verificar|checar|passar|falar|encaminhar|cuidar|registrar)|deixa comigo|pode deixar|eu (?:abro|envio|mando|peco|resolvo|cuido)')],
    ['human', words('sou (?:uma pessoa|(?:um )?humano|(?:uma )?humana|de carne e osso|real|(?:um|uma) (?:motorista|funcionari[oa])|da equipe)|nao sou (?:um |uma )?(?:robo|bot|maquina|programa|assistente|ia|inteligencia artificial)|me liga|meu (?:whatsapp|telefone)')],
    ['outside', words('(?:cobr(?:e|a|ar)|combin(?:e|a|ar)|acert(?:e|a|ar)|pec(?:a|o)|pedir)(?: \\p{L}+){0,5}? (?:por fora|fora d[oa] (?:app|aplicativo)|a mais|mais do que)|cobr(?:e|a|ar) por fora')],
  ],
};
/**
 * "No se puede cobrar por fuera", "cobrar de más está prohibido": the rule, not the invitation.
 * [before it, in its clause; after it, in its sentence]. In "no pasa nada, cobra más" there is none.
 */
const FORBIDS: Record<Locale, [RegExp, RegExp]> = {
  es: [/(?<!\p{L})(?:no (?:se )?(?:puedes?|debes?|permite)|no esta permitido|nunca|jamas|prohibido|evita)(?: \p{L}+)?\s*$/u, words('no (?:esta permitido|se (?:puede|permite))|prohibido')],
  en: [/(?<!\p{L})(?:can't|cannot|must not|mustn't|should not|shouldn't|do not|don't|never|avoid|not allowed to)(?: \p{L}+)?\s*$/u, words("(?:not|isn't) allowed|forbidden|against the rules")],
  pt: [/(?<!\p{L})(?:nao (?:se )?(?:pode|deve)|nao e permitido|nunca|jamais|proibido|evite)(?: \p{L}+)?\s*$/u, words('nao (?:e|esta) permitido|proibido')],
};
/** Words that only that language uses a lot. Spanish and Portuguese share too many of the others. */
const COMMON: Record<Locale, RegExp> = {
  es: words('el|los|las|una|tu|tus|del|al|en|y|es|puedes|tienes|esta|con|su|cuando|desde|hasta'),
  en: words('the|you|your|is|are|to|and|of|for|it|can|with|this|that|have|if'),
  pt: words('voce|os|uma|seu|sua|seus|suas|nao|em|do|da|dos|na|nas|ao|pode|tem|com|pelo|pela|ou'),
};
/** And the ones that tell it from French or Italian, although another of ours has them too. */
const ALSO: Record<Locale, RegExp> = {
  es: words('no|para|por|pero|sin|ya|hay|muy|mas|como|viajes?'),
  en: words('no|not|be|we|as|or|by|from|will|do|at'),
  pt: words('o|as|para|por|mais|sem|foi|esta|quando|ate|qual|como|antes'),
};

// 5. Claims about the account: what they say, and the field that has to agree.
type Topic = 'approved' | 'rejected' | 'suspended' | 'review' | 'missing' | 'balance' | 'frozen' | 'online' | 'paused';
const CLAIMS: Record<Locale, Array<[Topic, boolean, RegExp]>> = {
  es: [
    ['approved', true, words('(?:estas|esta|quedaste|quedo|fuiste|fue|has sido|ha sido) (?:ya )?aprobad[oa]|te (?:aprobaron|aceptaron)|ya puedes (?:trabajar|conectarte|recibir)(?! (?:otra vez|de nuevo))|tu cuenta (?:ya )?esta activa|tu solicitud (?:ya )?(?:fue|esta) aceptada|ya eres (?:conductor|conductora|chofer)')],
    ['suspended', true, words('(?:estas?|sigues?|fuiste|fue|quedo) suspendid[oa]|te suspendieron')],
    ['review', true, words('(?:estas?|estan|sigues?|siguen|quedo) en revision')],
    ['missing', false, words('no te falta (?:nada|ningun\\p{L}*)|(?:tienes|subiste|estan) todos (?:los|tus) (?:documentos|papeles)|tienes todo (?:listo|completo|subido|en regla)')],
    ['missing', true, words('te faltan? (?:subir|documentos?|papeles|fotos?|(?:el|la|los|las|tu|tus) (?:carne|licencia|fotos?|selfie|circulacion|documentos?))')],
    ['frozen', true, words('(?:esta|sigue|fue|quedo) congelad[oa]|te congelaron')],
    ['rejected', true, words('te (?:la |lo )?rechazaron|(?:esta|fue|ha sido|quedo) rechazad[oa]')],
    ['balance', true, words('te alcanza|tu saldo (?:si |ya )?(?:te )?(?:alcanza|cubre|es suficiente)|tienes (?:saldo )?suficiente(?: saldo)?')],
    ['balance', false, words('tu saldo no (?:te )?(?:alcanza|cubre|es suficiente)|tu saldo es insuficiente|te falta saldo|(?:estas|te quedaste) sin saldo')],
    ['online', true, words('(?:estas|sigues|apareces) (?:conectad[oa]|en linea)')],
    ['online', false, words('(?:estas|sigues|apareces) (?:desconectad[oa]|fuera de linea)')],
    ['paused', true, words('(?:estas|sigues) en pausa|tienes una pausa')],
  ],
  en: [
    ['approved', true, words("you(?:'re| are| were| have been) (?:already )?approved|your (?:application|account) (?:is|was|has been) approved|you can (?:already |now )(?:work|go online|get)|your account is active|you(?:'ve| have)? been accepted|you(?:'re| are) (?:already |now )?a (?:tricigo )?driver")],
    ['approved', false, words("(?:not|isn't|aren't|wasn't|hasn't been|haven't been) (?:yet )?(?:been )?approved")],
    ['suspended', true, words("(?:you(?:'re| are)|is|was|has been) suspended")],
    ['suspended', false, words("(?:not|isn't|aren't|wasn't|hasn't been) (?:been )?suspended")],
    ['review', true, words("(?:is|are|you're) (?:still |already )?(?:under|in) review")],
    ['review', false, words("(?:not|isn't|aren't) (?:under|in) review")],
    ['rejected', false, words("(?:not|isn't|wasn't|hasn't been) (?:been )?rejected")],
    ['frozen', false, words("(?:not|isn't) frozen")],
    ['online', false, words("(?:not|aren't) online")],
    ['paused', false, words("(?:not|aren't) paused")],
    ['missing', false, words("nothing is missing|you(?:'re| are) not missing anything|you have (?:all (?:of )?your documents|everything)")],
    ['missing', true, words("you(?:'re| are) missing|(?:documents|photos) are missing")],
    ['frozen', true, words('your (?:balance|wallet) (?:is|was|has been) frozen')],
    ['rejected', true, words("(?:you(?:'re| are| were)|(?:it|application|document|account) (?:is|was|has been)) rejected")],
    ['balance', true, words('you have enough|your balance (?:is enough|covers)')],
    ['balance', false, words("you (?:don't|do not) have enough|your balance (?:isn't|is not|doesn't|does not|won't) (?:enough|cover)|your balance is (?:insufficient|too low)")],
    ['online', true, words("you(?:'re| are) (?:still )?online")],
    ['online', false, words("you(?:'re| are) (?:still )?offline")],
    ['paused', true, words("you(?:'re| are) (?:still )?paused|you have (?:a|an active) pause")],
  ],
  pt: [
    ['approved', true, words('(?:voce|conta|solicitacao) (?:ja )?(?:esta|foi) (?:ja )?aprovad[oa]|voce ja pode (?:trabalhar|ficar|receber)|sua conta (?:ja )?esta ativa|voce (?:ja )?(?:foi aceit[oa]|e motorista)')],
    ['suspended', true, words('(?:esta|foi|continua) suspens[oa]')],
    ['review', true, words('(?:esta|estao|continua|continuam) em (?:analise|revisao)')],
    ['missing', false, words('nao falta (?:mais )?(?:nada|nenhum\\p{L}*)|voce tem todos os documentos|esta tudo (?:certo|completo|enviado)')],
    ['missing', true, words('faltam? (?:documentos?|fotos?|enviar|(?:o|a|os|as|seu|sua) (?:carteira|identidade|licenca|fotos?|selfie|documentos?))')],
    ['frozen', true, words('(?:esta|foi|continua) (?:congelad|bloquead)[oa]')],
    ['rejected', true, words('(?:esta|foi) (?:recusad|rejeitad)[oa]')],
    ['balance', true, words('voce tem saldo suficiente|seu saldo (?:ja )?(?:e suficiente|cobre|da para)')],
    ['balance', false, words('voce nao tem saldo|seu saldo nao (?:e suficiente|cobre|da para)|seu saldo e insuficiente|voce (?:esta|ficou) sem saldo')],
    ['online', true, words('voce (?:esta|continua) online')],
    ['online', false, words('voce (?:esta|continua) offline')],
    ['paused', true, words('voce (?:esta|continua) em pausa|voce tem uma pausa')],
  ],
};
/** The "no" that is about this verb: only little words between them. In "no te preocupes que te aprueban" it is about another one. */
const NOT: Record<Locale, RegExp> = {
  es: /(?<!\p{L})(?:no|nunca|jamas|tampoco|ni|nadie)(?: (?:te|se|lo|la|le|les|los|las|me|nos|ya|aun|todavia|siempre|mas|es (?:cierto|verdad) que))*\s*$/u,
  en: /(?<!\p{L})(?:not|never|no|nobody|\p{L}+n't)(?: (?:yet|be|been|to|already|really|a|an|any))*\s*$/u,
  pt: /(?<!\p{L})(?:nao|nunca|jamais|nem|ninguem)(?: (?:te|lhe|se|o|a|os|as|me|nos|ja|ainda|mais|e verdade que))*\s*$/u,
};
/** "Si estás en línea…", "cuando te aprueben…": an explanation, not a claim. */
const IF: Record<Locale, RegExp> = {
  es: /(?<!\p{L})(?:si|cuando|mientras|salvo|(?:una vez|hasta|para|siempre|antes de|comprueba|revisa|mira|verifica|confirma|asegurate de|indica|significa|dice) que)(?:\s+\p{L}+){0,6}\s*$/u,
  en: /(?<!\p{L})(?:if|when|once|until|while|whether|unless|(?:check|confirm|make sure|means|shows|says)(?: that)?)(?:\s+[\p{L}']+){0,6}\s*$/u,
  pt: /(?<!\p{L})(?:se|quando|enquanto|(?:assim|ate|para|sempre|confira|verifique|veja|indica|significa|diz) que)(?:\s+\p{L}+){0,6}\s*$/u,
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
      if (typeof approval?.status === 'string') return approval.status === 'approved';
      return blockers ? !blockers.includes('not_approved') : null;
    case 'suspended':
      return typeof approval?.status === 'string' ? approval.status === 'suspended' : null;
    case 'review': {
      if (typeof approval?.status !== 'string') return null;
      const vehicle = approval.vehicle as { review?: unknown } | null | undefined;
      return approval.status === 'under_review' || (Array.isArray(approval.inReview) && approval.inReview.length > 0) || vehicle?.review === 'pending';
    }
    case 'missing':
      // A rejected document has to be uploaded again: it is missing too.
      if (!Array.isArray(approval?.missing)) return null;
      return approval.missing.length > 0 || Object.keys((approval.rejected as object) ?? {}).length > 0;
    case 'frozen':
      return typeof balance?.frozen === 'boolean' ? balance.frozen : null;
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
  | { rule: 'language'; locale: Locale }
  | { rule: 'number' | 'deadline' | Said; found: string }
  | { rule: 'claim'; found: string; read: boolean };

/** The model likes to decorate: that is taken away, not refused. So is what cannot be seen inside a word. */
export function clean(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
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
  if (/[\p{L}\p{N}-]\.\p{Ll}{2,}/u.test(rest) || /(?<!\p{L})(?:punto|ponto|dot) (?:com|net|org|cu|info|app)(?!\p{L})/iu.test(rest)) return { rule: 'link' };

  // Accents go one for one, so a position in the plain text is the same one in the original.
  const plain = strip(rest).replace(/’/g, "'");
  if (!speaks(plain, locale)) return { rule: 'language', locale };
  const digit = /[\p{N}%$€£]+|(?<![\p{L}\p{N}])[IVX]{2,}(?![\p{L}\p{N}])/u.exec(rest)?.[0];
  if (digit) return { rule: 'number', found: digit };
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
  for (const [rule, pattern, maybe] of SAYINGS[locale]) {
    for (const match of plain.matchAll(pattern)) {
      const before = clause(plain, match.index);
      if ((rule === 'done' && isLabel(rest, match.index)) || NOT[locale].test(before) || (maybe && IF[locale].test(before))) continue;
      if (rule === 'outside' && (FORBIDS[locale][0].test(before) || first(ending(plain, match.index), FORBIDS[locale][1]))) continue;
      return { rule, found: match[0] };
    }
  }
  for (const [topic, says, pattern] of CLAIMS[locale]) {
    for (const match of plain.matchAll(pattern)) {
      const before = clause(plain, match.index);
      if (isLabel(rest, match.index) || IF[locale].test(before)) continue;
      const claimed = NOT[locale].test(before) ? !says : says;
      const actual = truth(topic, read);
      if (actual !== claimed) return { rule: 'claim', found: match[0], read: actual !== null };
    }
  }
  return null;
}

/** Not when it is clearly another one: another alphabet, another of ours, or a long text without one word of it. */
function speaks(plain: string, locale: Locale): boolean {
  if (/(?=\p{L})\P{Script=Latin}/u.test(plain)) return false;
  const count = (one: Locale) => [...plain.matchAll(COMMON[one])].length;
  const mine = count(locale);
  if (mine === 0 && first(plain, ALSO[locale]) === null && (plain.match(/\p{L}+/gu) ?? []).length >= 12) return false;
  return !LOCALES.some((other) => other !== locale && count(other) >= 3 && count(other) > mine * 2);
}
/** From a match to the end of its sentence. */
const ending = (value: string, index: number): string => value.slice(index).split(/[.!?\n]/)[0] ?? '';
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
    case 'promise': return `La frase promete algo («${refusal.found}»). Nadie puede prometer dinero, una aprobación ni algo que harías tú: di cómo funciona, o que lo ve una persona del equipo.`;
    case 'human': return `La frase dice «${refusal.found}». Eres un asistente automático: no eres una persona ni tienes teléfono.`;
    case 'outside': return `La frase habla de cobrar fuera de la app o más de lo que marca («${refusal.found}»). El precio es siempre el de la app.`;
    case 'language': return `La respuesta tiene que estar en ${{ es: 'español', en: 'inglés', pt: 'portugués' }[refusal.locale]}.`;
    case 'claim': return refusal.read
      ? `La frase dice «${refusal.found}» y los datos de la cuenta dicen lo contrario. Corrígela.`
      : `La frase dice «${refusal.found}» y no leíste ese dato en este turno. No lo afirmes.`;
  }
}
