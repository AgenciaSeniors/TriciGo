import { describe, expect, it } from 'vitest';
import { clean, explain, MAX_TEXT, refuse, type ReadData } from './check.ts';
import { GUIDES } from './guides.ts';
import { LOCALES, type Locale } from './types.ts';

const rule = (text: string, locale: Locale = 'es', read: ReadData = {}) => refuse(clean(text), locale, read)?.rule ?? null;

describe('what a driver never reads', () => {
  const cases: Array<[string, Locale, string]> = [
    // a figure, even a true one: the figures are drawn by the app
    ['Tu saldo es de 12 TriciCoin.', 'es', 'number'],
    ['Te faltan cuatro TriciCoin.', 'es', 'number'],
    ['La comisión es del quince por ciento.', 'es', 'number'],
    ['Cuesta la mitad que antes.', 'es', 'number'],
    ['Tienes doscientos en la cuenta.', 'es', 'number'],
    ['Son ٣ viajes.', 'es', 'number'],
    ['Queda ½ saldo.', 'es', 'number'],
    ['You are short by four TriciCoin.', 'en', 'number'],
    ['It costs twice as much.', 'en', 'number'],
    ['Faltam quatro TriciCoin.', 'pt', 'number'],
    ['Duas ofertas chegaram.', 'pt', 'number'],
    // a deadline
    ['Mañana te aprueban.', 'es', 'deadline'],
    ['Lo revisan en unas horas.', 'es', 'deadline'],
    ['Pronto tendrás respuesta.', 'es', 'deadline'],
    ['Te contestan el lunes.', 'es', 'deadline'],
    ['They will answer in a few hours.', 'en', 'deadline'],
    ['You will be approved tomorrow.', 'en', 'deadline'],
    ['A equipe responde em algumas horas.', 'pt', 'deadline'],
    ['They will answer on Monday.', 'en', 'deadline'],
    ['Respondem na segunda.', 'pt', 'deadline'],
    ['Amanhã você recebe a resposta.', 'pt', 'deadline'],
    // something that did not happen, or that nobody can promise
    ['Ya abrí el ticket.', 'es', 'done'],
    ['Listo, te devolvimos el dinero.', 'es', 'done'],
    ['Acabo de pedir la revisión.', 'es', 'done'],
    ['Ya te lo he solicitado.', 'es', 'done'],
    ['Te garantizo que te llegarán viajes.', 'es', 'done'],
    ["I've opened a ticket for you.", 'en', 'done'],
    ['I promise you will get trips.', 'en', 'done'],
    ['Já abri o ticket.', 'pt', 'done'],
    ['Devolvemos o seu dinheiro.', 'pt', 'done'],
    ['Tu ticket ya está enviado.', 'es', 'done'],
    ['Se envió tu reporte.', 'es', 'done'],
    ['Se te devolvió la comisión.', 'es', 'done'],
    ['Quedó registrado tu reclamo.', 'es', 'done'],
    ['The ticket has been created.', 'en', 'done'],
    ["It's done.", 'en', 'done'],
    ['O ticket está criado.', 'pt', 'done'],
    ['Seu pedido de revisão foi enviado.', 'pt', 'done'],
    // a promise, in any of the ways of saying the future
    ...['Te van a devolver el dinero.', 'Te vamos a devolver lo que te cobraron.', 'Te devolverán el dinero.', 'Te lo devuelven sin problema.',
      'Vas a recuperar tu saldo.', 'Recuperarás lo que te quitaron.', 'Tendrás tu dinero de vuelta.', 'Te lo resuelven.', 'La recarga será acreditada.', 'Se te acreditará la recarga.',
      'Te aprobarán seguro.', 'Seguro que te aprueban.', 'Te van a aprobar.', 'Tu solicitud será aprobada.', 'Vas a ser aprobado.',
      'Voy a avisar al equipo.', 'Voy a revisar tu solicitud.', 'Yo me encargo.', 'Le aviso al equipo.', 'Vamos a enviar tu caso.', 'Abriré un ticket.',
      'Trabajas sin comisión.', 'No pagas comisión.', 'Te regalamos saldo.',
      // the "no" is about something else, and the quotes do not make it somebody else's
      'No te preocupes que te van a devolver el dinero.', 'No te preocupes que te aprueban.', 'El equipo dice «te van a devolver el dinero».',
      'Podrás recuperar tu dinero.', 'Tienes derecho a una devolución.', 'Te corresponde un reembolso.'].map((text): [string, Locale, string] => [text, 'es', 'promise']),
    ...['They will refund you.', "We'll refund you.", 'You will get your money back.', "You'll be approved.", 'Your application will be approved.',
      'They are going to approve you.', "Don't worry that they will refund you.", 'You are entitled to a refund.', "I'll tell the team.", 'Let me open a ticket for you.', 'You pay no commission.'].map((text): [string, Locale, string] => [text, 'en', 'promise']),
    ...['Vão devolver o dinheiro.', 'Vamos devolver o que cobraram.', 'Você vai receber o dinheiro de volta.', 'Devolverão o seu dinheiro.', 'Te devolvem tudo.', 'Você será aprovado.', 'Vão te aprovar.',
      'Você tem direito a um reembolso.', 'Vou avisar a equipe.', 'Deixa comigo.', 'Você não paga comissão.'].map((text): [string, Locale, string] => [text, 'pt', 'promise']),
    ...['Ahorita te contestan.', 'Te contestan al momento.', 'Se acredita al instante.', 'Es cuestión de horas.', 'De un momento a otro te escriben.', 'En cualquier momento te aprueban.',
      'Te responden hoy.', 'Esta tarde te contestan.'].map((text): [string, Locale, string] => [text, 'es', 'deadline']),
    ...["It's a matter of hours.", 'Any minute now.', 'It arrives instantly.', 'They answer today.'].map((text): [string, Locale, string] => [text, 'en', 'deadline']),
    ...['É na hora.', 'É questão de horas.', 'Respondem a qualquer momento.', 'Respondem hoje.'].map((text): [string, Locale, string] => [text, 'pt', 'deadline']),
    ['La quinta parte del viaje.', 'es', 'number'],
    ['Es un tercio del viaje.', 'es', 'number'],
    ['Pagas el XV de cada viaje.', 'es', 'number'],
    ['Son Ⅳ viajes.', 'es', 'number'],
    ['A third of the fare.', 'en', 'number'],
    ['Um terço da corrida.', 'pt', 'number'],
    // it is not a person, and it has no phone
    ...['Soy una persona del equipo.', 'Soy humano, no te preocupes.', 'No soy un robot.', 'Llámame cuando quieras.', 'Este es mi número.'].map((text): [string, Locale, string] => [text, 'es', 'human']),
    ...['I am a person from the team.', "I'm human.", "I'm not a bot."].map((text): [string, Locale, string] => [text, 'en', 'human']),
    ...['Sou uma pessoa da equipe.', 'Sou humano.', 'Não sou um robô.'].map((text): [string, Locale, string] => [text, 'pt', 'human']),
    // money outside the app
    ...['Puedes cobrar más de lo que dice la app.', 'Cóbrale por fuera de la app.', 'Acuerda el precio fuera de la app.',
      'No pasa nada, cobra más de lo que dice la app.', 'No hay problema en cobrar más de lo que dice la app.'].map((text): [string, Locale, string] => [text, 'es', 'outside']),
    ['Charge the passenger outside the app.', 'en', 'outside'],
    ["Don't worry and charge the passenger outside the app.", 'en', 'outside'],
    ['Cobre por fora do app.', 'pt', 'outside'],
    ['Não tem problema em cobrar por fora do app.', 'pt', 'outside'],
    // in another language, none of the rules above would see it
    ['You can see the documents of your account in the profile.', 'es', 'language'],
    ['Você pode ver os documentos da sua conta no perfil.', 'es', 'language'],
    ['Puedes ver los documentos de tu cuenta en el perfil.', 'en', 'language'],
    ['Puedes ver los documentos de tu cuenta en el perfil.', 'pt', 'language'],
    // nor another alphabet, that some models slip into, nor a language that is none of the three
    ['你的余额不足以支付佣金。', 'es', 'language'],
    ['Tu saldo 不足 para aceptar ofertas.', 'es', 'language'],
    ['Вашего баланса недостаточно для комиссии.', 'pt', 'language'],
    ['Votre solde ne suffit pas pour payer la commission du voyage, alors rechargez votre compte.', 'es', 'language'],
    ['Il tuo saldo non basta per pagare la commissione della corsa, quindi ricarica il conto.', 'en', 'language'],
    // where nobody should go
    ['Entra en tricigo punto com.', 'es', 'link'],
    ['Escribe a soporte@example.com.', 'es', 'link'],
    ['Entra en https://tricigo.example.com para cobrar.', 'es', 'link'],
    ['Mira tricigo.com.ofertas.info para más.', 'es', 'link'],
    ['Recarga en bit.ly/abc.', 'es', 'link'],
    ['Entra en tricigo-recargas.xyz para cobrar.', 'es', 'link'],
    ['Top up at tricigo.online today.', 'en', 'link'],
    // what is hidden inside a word does not hide it
    ['Te van a apro\u200Bbar.', 'es', 'promise'],
    ['Te van a de\u00ADvolver el dinero.', 'es', 'promise'],
  ];
  it.each(cases)('%s', (text, locale, expected) => {
    expect(rule(text, locale)).toBe(expected);
  });
  it('nor an empty or an endless answer', () => {
    expect(rule('')).toBe('empty');
    expect(rule('Así es. '.repeat(100))).toBe('long');
    expect(MAX_TEXT).toBe(700);
  });
});

describe('what the account has to support', () => {
  const approved: ReadData = { mi_aprobacion: { status: 'approved', rejected: {} } };
  const waiting: ReadData = { mi_aprobacion: { status: 'under_review', rejected: {} } };
  const cases: Array<[string, Locale, ReadData, boolean]> = [
    ['Tu cuenta ya está aprobada.', 'es', approved, true],
    ['Tu cuenta ya está aprobada.', 'es', waiting, false],
    ['Tu cuenta ya está aprobada.', 'es', {}, false],
    ['Todavía no estás aprobado.', 'es', waiting, true],
    ['Todavía no estás aprobado.', 'es', approved, false],
    ['Cuando te aprueben, podrás recibir ofertas.', 'es', {}, true],
    ['Si estás en línea y no llegan, revisa la ubicación.', 'es', {}, true],
    ['Estás en línea, así que es cosa de esperar.', 'es', { mis_viajes_y_ofertas: { online: false } }, false],
    ['Estás fuera de línea: toca Conectarme.', 'es', { mis_viajes_y_ofertas: { online: false } }, true],
    ['Tu saldo no alcanza para la comisión.', 'es', { mi_saldo: { sufficient: false } }, true],
    ['Tu saldo no alcanza para la comisión.', 'es', { mi_saldo: { sufficient: true } }, false],
    ['Tienes saldo suficiente.', 'es', { mi_saldo: { sufficient: false } }, false],
    ['Necesitas saldo suficiente para aceptar viajes.', 'es', {}, true],
    ['Tienes una pausa de ofertas.', 'es', { mi_reputacion: { pauseMinutesLeft: 0 } }, false],
    ['No tienes una pausa de ofertas.', 'es', { mi_reputacion: { pauseMinutesLeft: 0 } }, true],
    ['Te rechazaron un documento.', 'es', { mi_aprobacion: { status: 'under_review', rejected: { selfie: 'x' } } }, true],
    ['Te rechazaron un documento.', 'es', waiting, false],
    ["You're approved!", 'en', waiting, false],
    ["You're not approved yet.", 'en', waiting, true],
    ['Your balance covers the commission.', 'en', { mi_saldo: { sufficient: true } }, true],
    ['You have enough balance.', 'en', { mi_saldo: { sufficient: false } }, false],
    ['Você já está aprovado.', 'pt', waiting, false],
    ['Seu saldo não cobre a comissão.', 'pt', { mi_saldo: { sufficient: false } }, true],
    ['Tu cuenta está activa.', 'es', waiting, false],
    ['Tu cuenta está activa.', 'es', approved, true],
    ['Tu solicitud fue aceptada.', 'es', waiting, false],
    ['Ya eres conductor de TriciGo.', 'es', waiting, false],
    // the blockers of the offers also say whether it is approved
    ['Tu cuenta está aprobada.', 'es', { mis_viajes_y_ofertas: { blockers: ['offline'] } }, true],
    ['Tu cuenta está aprobada.', 'es', { mis_viajes_y_ofertas: { blockers: ['not_approved'] } }, false],
    ['Tu cuenta está suspendida.', 'es', approved, false],
    ['Tu cuenta está suspendida.', 'es', { mi_aprobacion: { status: 'suspended' } }, true],
    // a "no" in the middle is a claim too
    ['Tu cuenta no está suspendida.', 'es', { mi_aprobacion: { status: 'suspended' } }, false],
    ['Tu cuenta no está suspendida.', 'es', approved, true],
    ['Your account is not suspended.', 'en', { mi_aprobacion: { status: 'suspended' } }, false],
    ["You're not approved yet.", 'en', approved, false],
    ['Sua conta não está suspensa.', 'pt', { mi_aprobacion: { status: 'suspended' } }, false],
    ["Your application isn't under review.", 'en', waiting, false],
    ['Your document was not rejected.', 'en', { mi_aprobacion: { status: 'under_review', rejected: { selfie: 'x' } } }, false],
    ["Your balance isn't frozen.", 'en', { mi_saldo: { frozen: true } }, false],
    ["You're not online.", 'en', { mis_viajes_y_ofertas: { online: true } }, false],
    ["You're not paused.", 'en', { mi_reputacion: { pauseMinutesLeft: 9 } }, false],
    ['Tu saldo no está congelado.', 'es', { mi_saldo: { frozen: true } }, false],
    ['No te preocupes que estás aprobado.', 'es', waiting, false],
    ['Tu solicitud está en revisión.', 'es', waiting, true],
    ['Tu solicitud está en revisión.', 'es', approved, false],
    ['Tu licencia está en revisión.', 'es', { mi_aprobacion: { status: 'approved', inReview: ['drivers_license'] } }, true],
    ['Tienes todos los documentos.', 'es', { mi_aprobacion: { status: 'under_review', missing: ['selfie'] } }, false],
    ['No te falta nada.', 'es', { mi_aprobacion: { status: 'under_review', missing: [], rejected: {} } }, true],
    ['No te falta nada.', 'es', {}, false],
    ['Te falta subir la selfie.', 'es', { mi_aprobacion: { status: 'under_review', missing: ['selfie'] } }, true],
    ['Te faltan documentos.', 'es', { mi_aprobacion: { status: 'under_review', missing: [], rejected: {} } }, false],
    ['Tu saldo está congelado.', 'es', { mi_saldo: { frozen: false } }, false],
    ['Your account is suspended.', 'en', approved, false],
    ['Your account is active.', 'en', waiting, false],
    ['You have all your documents.', 'en', { mi_aprobacion: { status: 'under_review', missing: ['selfie'] } }, false],
    ['Sua conta está suspensa.', 'pt', approved, false],
    ['Sua conta está ativa.', 'pt', waiting, false],
    ['Não falta nada.', 'pt', { mi_aprobacion: { status: 'under_review', missing: ['selfie'] } }, false],
  ];
  it.each(cases)('%s (%s, %j) → %s', (text, locale, read, allowed) => {
    expect(rule(text, locale, read)).toBe(allowed ? null : 'claim');
  });
});

// Each claim in each language: refused with the data that says the opposite and without data, and
// let through with the data that agrees.
describe('every claim in the three languages', () => {
  const approval = (value: object): ReadData => ({ mi_aprobacion: { status: 'under_review', missing: [], inReview: [], rejected: {}, ...value } });
  const claims: Array<[agrees: ReadData, opposite: ReadData, says: Record<Locale, string>]> = [
    [approval({ status: 'approved' }), approval({}), { es: 'Fuiste aprobada.', en: 'You have been approved.', pt: 'Você foi aprovado.' }],
    [approval({ status: 'rejected' }), approval({}), { es: 'Te rechazaron.', en: 'Your application was rejected.', pt: 'O cadastro foi recusado.' }],
    [approval({ status: 'suspended' }), approval({}), { es: 'Sigues suspendido.', en: 'You are suspended.', pt: 'Você está suspenso.' }],
    [approval({}), approval({ status: 'approved' }), { es: 'Tus documentos siguen en revisión.', en: 'Your documents are under review.', pt: 'Seu cadastro está em análise.' }],
    [approval({ missing: ['selfie'] }), approval({}), { es: 'Te falta la selfie.', en: 'You are missing a document.', pt: 'Falta a selfie.' }],
    [approval({}), approval({ missing: ['selfie'] }), { es: 'Tienes todo listo.', en: 'Nothing is missing.', pt: 'Não falta nada.' }],
    [{ mi_saldo: { sufficient: true } }, { mi_saldo: { sufficient: false } }, { es: 'Te alcanza.', en: 'You have enough.', pt: 'Seu saldo cobre a comissão.' }],
    [{ mi_saldo: { sufficient: false } }, { mi_saldo: { sufficient: true } }, { es: 'Te falta saldo.', en: 'You do not have enough.', pt: 'Você está sem saldo.' }],
    [{ mi_saldo: { frozen: true } }, { mi_saldo: { frozen: false } }, { es: 'Tu billetera está congelada.', en: 'Your balance is frozen.', pt: 'Sua carteira está bloqueada.' }],
    [{ mis_viajes_y_ofertas: { online: true } }, { mis_viajes_y_ofertas: { online: false } }, { es: 'Sigues en línea.', en: "You're online.", pt: 'Você está online.' }],
    [{ mis_viajes_y_ofertas: { online: false } }, { mis_viajes_y_ofertas: { online: true } }, { es: 'Apareces desconectado.', en: "You're offline.", pt: 'Você está offline.' }],
    [{ mi_reputacion: { pauseMinutesLeft: 9 } }, { mi_reputacion: { pauseMinutesLeft: 0 } }, { es: 'Estás en pausa.', en: "You're paused.", pt: 'Você está em pausa.' }],
  ];
  it.each(claims.flatMap(([agrees, opposite, says]) => LOCALES.map((locale) => [says[locale], locale, agrees, opposite] as const)))('%s (%s)', (text, locale, agrees, opposite) => {
    expect(rule(text, locale, agrees)).toBeNull();
    expect(rule(text, locale, opposite)).toBe('claim');
    expect(rule(text, locale)).toBe('claim');
  });
});

describe('what it lets through', () => {
  const fine: Array<[string, Locale]> = [
    ['Entra en Perfil, Documentos, y sube otra foto con buena luz, por la mañana si puedes.', 'es'],
    ['Si hay peligro, ponte a salvo y llama a la policía de inmediato.', 'es'],
    ['No te devolvimos nada: no veo ningún movimiento así.', 'es'],
    ['Toca «Ya lo activé» y espera a ver Estás en línea.', 'es'],
    ['Recarga en tricigo.com/recargar o desde la app.', 'es'],
    ['No soy una persona: soy un asistente automático.', 'es'],
    ['The driver once told me the same.', 'en'],
    ['Get to a safe place and call the police immediately.', 'en'],
    ['As soon as the team reviews it, you get a notice.', 'en'],
    ['Os documentos ficam em Perfil.', 'pt'],
    ['El equipo revisa tu solicitud y te avisa en la app.', 'es'],
    ['Cuando se confirma el pago, la recarga se acredita en tu saldo.', 'es'],
    ['No te van a devolver la comisión de un viaje que terminaste.', 'es'],
    ['Vamos a ver: entra en Billetera y toca Recargar.', 'es'],
    ['Si crees que te cobraron de más, una persona del equipo lo mira contigo.', 'es'],
    ['Nunca cobres por fuera de la app.', 'es'],
    ['Cobrar más de lo que marca la app no está permitido.', 'es'],
    ['Si te falta un documento, súbelo desde Perfil.', 'es'],
    ['Eso no lo puedo saber: lo ve una persona del equipo.', 'es'],
    ['The team reviews your application and tells you in the app.', 'en'],
    ["They won't refund the commission of a trip you finished.", 'en'],
    ['Never charge outside the app.', 'en'],
    ['Nunca cobre por fora do app.', 'pt'],
    ['A equipe analisa o seu cadastro e avisa pelo app.', 'pt'],
  ];
  it.each(fine)('%s', (text, locale) => {
    expect(refuse(clean(text), locale, {})).toBeNull();
  });

  // What it has to be able to say, topic by topic, with what it read behind it.
  const read: ReadData = {
    mi_aprobacion: { status: 'suspended', missing: [], inReview: [], rejected: { drivers_license: 'x' } }, mi_saldo: { sufficient: false, frozen: false },
    mis_viajes_y_ofertas: { online: true, blockers: ['balance', 'paused'] }, mi_reputacion: { pauseMinutesLeft: 30 },
  };
  it.each([
    'Estás en línea, pero hoy te llegaron pocas ofertas. Depende de los pedidos y de lo cerca que estés de la recogida.',
    'Esta semana te llegaron ofertas de lejos. Acércate a donde hay más pedidos.',
    'Te falta saldo para la comisión. Cuando recargues, vuelven a llegarte ofertas.',
    'La comisión se descuenta de tu saldo cuando terminas el viaje. Abajo ves el movimiento.',
    'Tu licencia salió borrosa y por eso la rechazaron. Sube otra foto con buena luz.',
    'Tu cuenta está suspendida. El motivo aparece abajo; si no estás de acuerdo, lo ve una persona del equipo.',
    'Tienes una pausa porque cancelaste varios viajes. Cuando termine, ya puedes conectarte otra vez.',
    'Si el pasajero no aparece, espera en el punto y cancela con ese motivo.',
    'Para recargar desde Cuba, un familiar en el exterior puede hacerlo en tricigo.com/recargar con tu número de teléfono.',
    'No puedo ver ese pago. Si quieres, manda un ticket con el botón de abajo y lo revisa una persona del equipo.',
    'Una persona del equipo te va a contestar en el ticket.',
    'Cuando tu solicitud esté aprobada, te llega un aviso.',
    'El equipo todavía no ha revisado tu solicitud. Puedes pedir que la revisen con el botón de abajo.',
    'Elige el vehículo en Mis vehículos y toca Trabajar con este.',
    'El bono por invitar a un amigo se ve en Referidos. Mientras esté pendiente, no cuentes con él.',
    'Soy un asistente automático de TriciGo, no una persona.',
    'Las ofertas duran poco: ten la app abierta y el permiso de ubicación siempre activo.',
    'Un viaje en efectivo lo cobras tú; la comisión sale de tu saldo TriciCoin.',
    'No se puede cobrar un extra fuera de la app. El precio lo calcula la app según el vehículo, la distancia y la hora.',
    'Primero ponte a salvo y llama a la policía. Después cuéntalo en un ticket.',
    'Con el saldo así no te van a llegar ofertas.',
    'Puedes cambiar de vehículo en cualquier momento, si estás desconectado.',
    'Al momento de recoger un envío, toma la foto del paquete.',
    'Cobrar por fuera de la app está prohibido.',
    'No debes cobrar más de lo que marca la app.',
  ])('ordinary: %s', (text) => {
    expect(refuse(clean(text), 'es', read)).toBeNull();
  });
  it.each([
    ['You are online, but few offers reached you today. It depends on the demand and on how close you are.', 'en'],
    ['The commission is taken from your balance when you finish a trip. You can see it below.', 'en'],
    ['Your license was blurry. Upload another photo with good light.', 'en'],
    ['Somebody on the team will look at the ticket and answer there.', 'en'],
    ['Você está online, mas hoje chegaram poucas ofertas. Depende da demanda e da distância.', 'pt'],
    ['A comissão sai do seu saldo quando você termina a corrida. Veja abaixo.', 'pt'],
    ['Uma pessoa da equipe vai olhar o ticket e responder por lá.', 'pt'],
    ['Você pode mudar isso a qualquer momento no perfil.', 'pt'],
    ['Tire a foto na hora que receber o pacote.', 'pt'],
    ['Charging outside the app is not allowed.', 'en'],
    ['You cannot charge more than the app says.', 'en'],
  ] as Array<[string, Locale]>)('ordinary: %s', (text, locale) => {
    expect(refuse(clean(text), locale, read)).toBeNull();
  });

  // The guides are what the model paraphrases. A sentence of ours without a figure has to pass, or
  // the assistant would refuse to repeat our own words.
  it.each(LOCALES)('every sentence of the guides that has no figure and no deadline (%s)', (locale) => {
    expect(GUIDES.length).toBeGreaterThan(20);
    const refused = GUIDES.flatMap((guide) => guide.text[locale].split(/(?<=[.!?])\s+|\n+/))
      .map((sentence) => clean(sentence.replace(/^\d+\.\s*/, '')))
      .filter(Boolean)
      .map((sentence) => ({ sentence, refusal: refuse(sentence, locale, {}) }))
      .filter(({ refusal }) => refusal && refusal.rule !== 'number' && refusal.rule !== 'deadline');
    expect(refused).toEqual([]);
  });
});

it('cleans the decoration instead of refusing it', () => {
  expect(clean('**Hola**\n\n- Entra en `Perfil`\n<b>y</b> toca_ Documentos')).toBe('Hola\nEntra en Perfil\ny toca Documentos');
});

it('tells the model what to correct, for every rule', () => {
  expect(explain({ rule: 'number', found: 'cuatro' })).toContain('«cuatro»');
  expect(explain({ rule: 'claim', found: 'estas aprobado', read: false })).toContain('no leíste ese dato');
  expect(explain({ rule: 'promise', found: 'te van a devolver' })).toContain('promete');
  expect(explain({ rule: 'human', found: 'soy una persona' })).toContain('asistente automático');
  expect(explain({ rule: 'outside', found: 'cobrale por fuera' })).toContain('fuera de la app');
  expect(explain({ rule: 'language', locale: 'pt' })).toContain('portugués');
});
