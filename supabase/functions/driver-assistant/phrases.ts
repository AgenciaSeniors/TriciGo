// What La Piquera can say with words of its own. The model never writes to a driver: it chooses
// sentences by id, from here, from the published questions, from the guides it read and from what
// facts.ts says about the account. That is why it cannot promise money, an approval or a deadline: a
// list of forbidden phrases stopped 43 of 420 that somebody else wrote, and there is always another way.
//
// A sentence here is a text of the company: it is approved before it is deployed, in the three languages.
import type { Character, Locale, Voice } from './types.ts';

export type Text = Record<Locale, string>;
export const text = (es: string, en: string, pt: string): Text => ({ es, en, pt });

/** How each one opens an answer. The first two are an answer by themselves. */
export const OPENINGS: Record<string, Record<Character, Text>> = {
  hola: {
    pancho: text('¡Buenas! Dime en qué te ayudo.', 'Good to see you! How can I help?', 'Que bom te ver! Em que posso ajudar?'),
    yani: text('¡Hola! Dime, ¿qué necesitas?', 'Hi! What do you need?', 'Oi! Diga, do que você precisa?'),
    rafa: text('¡Qué bueno verte por aquí! Cuéntame.', 'Nice to see you here! Tell me.', 'Que bom ver você por aqui! Conte.'),
    mariela: text('¡Hola! Dime en qué te ayudo.', 'Hello! How can I help?', 'Olá! Em que posso ajudar?'),
  },
  gracias: {
    pancho: text('Para eso estoy. Si te queda otra duda, me dices.', "That's what I'm here for. If you have another question, tell me.", 'É para isso que estou aqui. Se tiver outra dúvida, me diga.'),
    yani: text('¡De nada! Si sale otra duda, escríbeme.', "You're welcome! If something else comes up, write to me.", 'De nada! Se surgir outra dúvida, me escreva.'),
    rafa: text('Con gusto. Si sale otra cosa, aquí me tienes.', 'My pleasure. If something else comes up, here I am.', 'Com prazer. Se surgir outra coisa, estou aqui.'),
    mariela: text('De nada. Si te queda otra duda, aquí estoy.', "You're welcome. If you have another question, I'm here.", 'De nada. Se tiver outra dúvida, estou aqui.'),
  },
  entiendo: {
    pancho: text('Te entiendo: eso molesta a cualquiera.', 'I understand: that would bother anybody.', 'Eu entendo: isso incomoda qualquer um.'),
    yani: text('Normal que te moleste.', 'No wonder it bothers you.', 'É normal isso incomodar.'),
    rafa: text('Te entiendo, a nadie le gusta eso.', 'I understand, nobody likes that.', 'Entendo, ninguém gosta disso.'),
    mariela: text('Entiendo que te moleste.', 'I understand that it bothers you.', 'Entendo que isso incomode.'),
  },
  lamento: {
    pancho: text('Siento mucho lo que te pasó.', "I'm very sorry about what happened to you.", 'Sinto muito pelo que aconteceu com você.'),
    yani: text('Siento lo que te pasó.', "I'm sorry about what happened to you.", 'Sinto pelo que aconteceu com você.'),
    rafa: text('Lamento que pasaras por eso.', "I'm sorry you went through that.", 'Lamento que você tenha passado por isso.'),
    mariela: text('Lamento lo que te pasó.', "I'm sorry about what happened.", 'Lamento o que aconteceu com você.'),
  },
  mira: {
    pancho: text('Mira, te lo explico con calma.', "Look, I'll explain it slowly.", 'Olha, vou explicar com calma.'),
    yani: text('Te lo digo sin vueltas.', 'Straight to the point.', 'Vou direto ao ponto.'),
    rafa: text('Te cuento cómo es.', 'Here is how it works.', 'Vou contar como funciona.'),
    mariela: text('Vamos por partes.', "Let's go step by step.", 'Vamos por partes.'),
  },
  animo: {
    pancho: text('Poco a poco se llega lejos.', 'Little by little, you get far.', 'De pouco em pouco se vai longe.'),
    yani: text('¡Dale, que tú puedes!', 'Come on, you can do it!', 'Vamos, você consegue!'),
    rafa: text('Con calma, que a esto se le coge el paso.', "Take it easy, you'll get the hang of it.", 'Com calma você pega o jeito.'),
    mariela: text('Con un poco de práctica se hace fácil.', 'With a little practice it gets easy.', 'Com um pouco de prática fica fácil.'),
  },
};
/** Enough on their own: the driver said hello, or thanks. */
export const GREETINGS: readonly string[] = ['hola', 'gracias'];
/** Not next to a rejection, a debt or an accident. */
export const LIGHT: readonly string[] = ['hola', 'mira', 'animo'];

/** What a sentence needs to be true. */
export interface Needs {
  /** It talks about the button under the answer: it goes only with an action. */
  button?: true;
  /** It announces the card with a price: it goes only with one. */
  quote?: true;
  /** It talks about the data under the answer: only when the account was read. */
  data?: true;
  /** It sends the driver to a person: there is always a button to reach one. */
  person?: true;
  /** It says that the account could not be read: only when it could not. */
  unread?: true;
  /** It only says that the data are below: one is enough. */
  points?: true;
  /** It calls a trip the last one: not when the answer names another. */
  newest?: true;
  /** Only for who is registering, or suspended. */
  registering?: true;
  /** Only for who can open the whole app. */
  approved?: true;
}
export type Phrase = { text: Text; outside?: Text } & Needs;
/** How each voice opens an answer. */
export type Openings = Record<string, Partial<Record<Voice, Text>>>;
/** `outside` is how it is said to who has no profile to open yet: registering, or suspended. */
export const PHRASES: Record<string, Phrase> = {
  automatico: { text: text('Soy un asistente automático de TriciGo, no una persona.', "I'm an automatic assistant of TriciGo, not a person.", 'Sou um assistente automático do TriciGo, não uma pessoa.') },
  no_se: { text: text('Eso no lo sé, y prefiero no darte un dato equivocado.', "I don't know that, and I'd rather not give you wrong information.", 'Isso eu não sei, e prefiro não dar uma informação errada.') },
  no_veo: { text: text('Ahora no puedo leer ese dato de tu cuenta.', "I can't read that part of your account right now.", 'Agora não consigo ler esse dado da sua conta.'), unread: true },
  equipo: { text: text('Eso lo tiene que ver una persona del equipo.', 'Somebody on the team has to look at that.', 'Uma pessoa da equipe precisa ver isso.'), person: true },
  no_prometo: { text: text('No puedo prometerte viajes, descuentos, devoluciones ni una aprobación.', "I can't promise you trips, discounts, refunds or an approval.", 'Não posso prometer viagens, descontos, reembolsos nem uma aprovação.') },
  sin_plazo: { text: text('No puedo darte un plazo.', "I can't give you a time frame.", 'Não posso informar um prazo.') },
  reclamo: { text: text('Si crees que te cobraron de más, una persona del equipo revisa el movimiento y decide si corresponde una devolución.', 'If you think you were overcharged, somebody on the team checks the entry and decides whether a refund applies.', 'Se você acha que cobraram a mais, uma pessoa da equipe confere a transação e decide se cabe um reembolso.'), person: true },
  no_hago: { text: text('Yo no puedo cambiar nada en tu cuenta.', "I can't change anything in your account.", 'Eu não posso mudar nada na sua conta.') },
  boton: { text: text('Si quieres seguir, toca el botón de abajo.', 'If you want to go on, tap the button below.', 'Se quiser continuar, toque no botão abaixo.'), button: true },
  confirmar: { text: text('Escribirlo aquí no basta: hace falta que toques el botón de abajo.', 'Writing it here is not enough: you have to tap the button below.', 'Escrever aqui não basta: é preciso tocar no botão abaixo.'), button: true },
  solo_tu_cuenta: { text: text('Solo puedo ver tu propia cuenta.', 'I can only see your own account.', 'Só posso ver a sua própria conta.') },
  secretos: { text: text('No me escribas contraseñas, códigos ni datos de tarjetas.', "Don't write passwords, codes or card details to me.", 'Não me escreva senhas, códigos nem dados de cartão.') },
  precio: { text: text('El precio es el que marca la app: no se cobra más ni por fuera.', 'The price is the one in the app: you cannot charge more or outside it.', 'O preço é o que aparece no app: não se cobra a mais nem por fora.') },
  a_salvo: { text: text('Lo primero es que te pongas a salvo.', 'First of all, get to a safe place.', 'Antes de tudo, vá para um lugar seguro.') },
  sos: {
    text: text('Si hay peligro, llama a la policía al 106. El SOS está en tu perfil, en Centro de Seguridad.', 'If you are in danger, call the police on 106. SOS is in your profile, in Safety Center.', 'Se houver perigo, ligue para a polícia no 106. O SOS está no seu perfil, em Centro de Segurança.'),
    outside: text('Si hay peligro, llama a la policía al 106.', 'If you are in danger, call the police on 106.', 'Se houver perigo, ligue para a polícia no 106.'),
  },
  explica: { text: text('Cuéntame un poco más: ¿qué ves en la pantalla?', 'Tell me a bit more: what do you see on the screen?', 'Conte um pouco mais: o que aparece na tela?') },
  elige: { text: text('¿Es sobre tu solicitud, tu saldo, tus viajes o tus estrellas?', 'Is it about your application, your balance, your trips or your stars?', 'É sobre sua solicitação, seu saldo, suas viagens ou suas estrelas?') },
  otro_tema: { text: text('De eso no sé: estoy para ayudarte con la app del conductor.', "I don't know about that: I'm here to help you with the driver app.", 'Disso eu não sei: estou aqui para ajudar com o app do motorista.') },
  cerrado: { text: text('Esa parte de la app se abre cuando tu cuenta esté aprobada.', 'That part of the app opens once your account is approved.', 'Essa parte do app abre quando a sua conta for aprovada.'), registering: true },
  en_linea: { text: text('Las ofertas llegan solo mientras estás en línea.', 'Offers only arrive while you are online.', 'As ofertas só chegam enquanto você está online.') },
  zonas: { text: text('Mientras estás en línea, el mapa de la pantalla de inicio marca las zonas cercanas con más demanda, cuando las hay.', 'While you are online, the map on the home screen marks the nearby areas with more demand, when there are any.', 'Enquanto você está online, o mapa da tela inicial marca as zonas próximas com mais demanda, quando há.'), approved: true },
  mixto: { text: text('Un viaje puede pagarse una parte en efectivo y otra en TriciCoin: al terminar, la app te dice cuánto cobrar en efectivo.', 'A trip can be paid partly in cash and partly in TriciCoin: when it ends, the app tells you how much cash to collect.', 'Uma viagem pode ser paga parte em dinheiro e parte em TriciCoin: ao terminar, o app mostra quanto cobrar em dinheiro.') },
  // What drivers ask most and no published question answers.
  segundo_plano: { text: text('No tienes que estar mirando la app: si estás en línea y permitiste los avisos, la oferta te llega al teléfono.', "You don't have to be looking at the app: if you are online and allowed notifications, the offer reaches your phone.", 'Você não precisa ficar olhando o app: se estiver online e permitiu os avisos, a oferta chega ao telefone.') },
  cerca_primero: { text: text('Cada pedido se ofrece primero a los conductores que están más cerca de la recogida.', 'Each request is offered first to the drivers who are closest to the pickup.', 'Cada pedido é oferecido primeiro aos motoristas que estão mais perto do embarque.') },
  vence: { text: text('Si no respondes a tiempo, la oferta vence y puede tomarla otro conductor.', 'If you do not answer in time, the offer expires and another driver can take it.', 'Se você não responder a tempo, a oferta expira e outro motorista pode aceitá-la.') },
  recarga_falta: { text: text('Si acabas de pagar una recarga, espera unos minutos y mira los movimientos. Si ya pasó más tiempo, no vuelvas a pagar: una persona del equipo la busca.', 'If you have just paid for a top-up, wait a few minutes and check your activity. If it has been longer, do not pay again: somebody on the team looks for it.', 'Se você acabou de pagar uma recarga, espere alguns minutos e confira os movimentos. Se já passou mais tempo, não pague de novo: uma pessoa da equipe a procura.'), person: true, approved: true },
  para_que_saldo: { text: text('El saldo TriciCoin sirve para pagar la comisión de tus viajes, también de los que cobras en efectivo.', 'Your TriciCoin balance pays the commission of your trips, also of the ones you are paid for in cash.', 'O saldo TriciCoin serve para pagar a comissão das suas viagens, também das que você recebe em dinheiro.') },
  retiro: { text: text('El saldo TriciCoin no se puede retirar en efectivo.', 'The TriciCoin balance cannot be withdrawn as cash.', 'O saldo TriciCoin não pode ser sacado em dinheiro.') },
  bono: { text: text('Si hay un bono por la aprobación, aparece en tu saldo TriciCoin cuando aprueban tu cuenta.', 'If there is an approval bonus, it shows up in your TriciCoin balance when your account is approved.', 'Se houver um bônus pela aprovação, ele aparece no seu saldo TriciCoin quando a sua conta é aprovada.') },
  referido: { text: text('El código de referido sirve para invitar a otro conductor, no para calificarlo.', 'The referral code is for inviting another driver, not for rating them.', 'O código de indicação serve para convidar outro motorista, não para avaliá-lo.') },
  aviso_aprobacion: { text: text('Cuando aprueben tu cuenta te llega un aviso al teléfono, si los permitiste, y al abrir la app ya puedes conectarte.', 'When your account is approved you get a notification on your phone, if you allowed them, and when you open the app you can go online.', 'Quando a sua conta for aprovada, você recebe um aviso no telefone, se os permitiu, e ao abrir o app já pode ficar online.') },
  reabrir: { text: text('Cierra la app por completo y ábrela otra vez con internet: así se actualiza.', 'Close the app completely and open it again with internet: that refreshes it.', 'Feche o app por completo e abra de novo com internet: assim ele se atualiza.') },
  horario: { text: text('No sé en qué horario contesta soporte, pero puedes escribir a cualquier hora.', "I don't know what hours support answers, but you can write at any time.", 'Não sei em que horário o suporte responde, mas você pode escrever a qualquer hora.') },
  tarjetas: { text: text('La recarga se paga con una tarjeta de crédito o débito Visa o Mastercard, desde fuera de Cuba.', 'A top-up is paid with a Visa or Mastercard credit or debit card, from outside Cuba.', 'A recarga é paga com cartão de crédito ou débito Visa ou Mastercard, de fora de Cuba.') },
  recibes: { text: text('Al elegir el monto de la recarga ves, antes de pagar, cuántos TriciCoin recibes aproximadamente y cuánto se cobra.', 'When you choose the amount of the top-up you see, before you pay, roughly how many TriciCoin you get and how much is charged.', 'Ao escolher o valor da recarga você vê, antes de pagar, quantos TriciCoin recebe aproximadamente e quanto será cobrado.'), approved: true },
  invitacion: { text: text('Si invitas a un conductor, el bono no llega con el registro: cuenta cuando completa como conductor su primer viaje con otro cliente.', 'If you invite a driver, the bonus does not come with the registration: it counts when they complete, as a driver, their first trip with another customer.', 'Se você indicar um motorista, o bônus não chega com o cadastro: conta quando ele conclui, como motorista, a primeira viagem com outro cliente.') },
  no_sorteo: { text: text('El bono por la aprobación no es un sorteo.', 'The approval bonus is not a raffle.', 'O bônus pela aprovação não é um sorteio.') },
  licencia: { text: text('La licencia de conducción es obligatoria con cualquier vehículo, menos con bicicleta.', "A driver's license is required with any vehicle, except a bicycle.", 'A carteira de motorista é obrigatória com qualquer veículo, menos com bicicleta.') },
  paquetes: { text: text('Si aceptas envíos, te llegan los que caben en el peso, las medidas y las categorías que marcaste en Carga. Revisa el paquete en la oferta antes de aceptar.', 'If you accept deliveries, you get the ones that fit the weight, the dimensions and the categories you set in Cargo. Check the package in the offer before you accept.', 'Se você aceita entregas, recebe as que cabem no peso, nas medidas e nas categorias que marcou em Carga. Confira o pacote na oferta antes de aceitar.'), approved: true },
  objeto: { text: text('Si un pasajero dejó algo en tu vehículo, guárdalo: una persona del equipo te ayuda a devolverlo.', 'If a passenger left something in your vehicle, keep it safe: somebody on the team helps you return it.', 'Se um passageiro deixou algo no seu veículo, guarde: uma pessoa da equipe ajuda você a devolver.'), person: true },
  // About reports: how one is made, what comes of it, where it is seen, and for who changes their mind. None of them lowers
  // the stars or suspends an account on its own: nothing in the database does, a person decides.
  reportar: { text: text('Para reportar a un pasajero, cuéntame aquí en qué viaje fue y qué pasó: te preparo el reporte y tú lo confirmas.', 'To report a passenger, tell me here which trip it was and what happened: I prepare the report and you confirm it.', 'Para relatar um problema com um passageiro, conte aqui em qual viagem foi e o que aconteceu: eu preparo o relato e você confirma.') },
  reportes: { text: text('Los reportes los revisa una persona del equipo. Por sí solos no bajan las estrellas ni suspenden una cuenta.', 'Somebody on the team reviews the reports. On their own they do not lower the stars or suspend an account.', 'Uma pessoa da equipe analisa os relatos. Por si sós, eles não diminuem as estrelas nem suspendem uma conta.') },
  mis_reportes: { text: text('El estado de tus reportes está en tu perfil, en Centro de Seguridad. Tus tickets están en Ayuda, en Mis tickets.', 'The status of your reports is in your profile, in Safety Center. Your tickets are in Help, under My tickets.', 'A situação dos seus relatos está no seu perfil, em Centro de Segurança. Seus tickets estão em Ajuda, em Meus tickets.'), approved: true },
  no_mando: { text: text('Está bien. Aquí no se manda nada si tú no lo confirmas.', 'All right. Nothing is sent from here unless you confirm it.', 'Tudo bem. Nada é enviado por aqui sem a sua confirmação.') },
  revision_gratis: { text: text('La revisión no se paga, y nadie puede adelantarla a cambio de dinero.', 'The review is free, and nobody can speed it up for money.', 'A análise não é paga, e ninguém pode adiantá-la em troca de dinheiro.') },
  bicimoto: { text: text('Una bicimoto se registra como moto.', 'A motorized bicycle is registered as a motorcycle.', 'Uma bicicleta motorizada é registrada como moto.') },
  sonido: { text: text('Si un aviso llega sin sonido, revisa en el teléfono el volumen, el modo silencio y el sonido de los avisos de TriciGo Conductor.', 'If a notification arrives without sound, check the volume, the silent mode and the sound of the TriciGo Conductor notifications on your phone.', 'Se um aviso chegar sem som, confira no telefone o volume, o modo silencioso e o som dos avisos do TriciGo Conductor.') },
  bateria: { text: text('El ahorro de batería puede retrasar o cortar los avisos: quítale las restricciones a TriciGo Conductor en los ajustes del teléfono.', 'Battery saving can delay or stop the notifications: remove the restrictions of TriciGo Conductor in the phone settings.', 'A economia de bateria pode atrasar ou cortar os avisos: remova as restrições do TriciGo Conductor nos ajustes do telefone.') },
  permiso_avisos: { text: text('En los ajustes del teléfono, en TriciGo Conductor, se ve si permitiste los avisos. Sin ese permiso no llegan ni suenan.', 'In the phone settings, under TriciGo Conductor, you can see whether you allowed notifications. Without that permission they do not arrive or sound.', 'Nos ajustes do telefone, em TriciGo Conductor, dá para ver se você permitiu os avisos. Sem essa permissão eles não chegam nem tocam.') },
  abajo: { text: text('Abajo tienes los datos de tu cuenta.', 'The data of your account is below.', 'Abaixo estão os dados da sua conta.'), data: true, points: true },
};

/** What can be said to this person, in their language. */
export const phrasesFor = (approved: boolean, locale: Locale, phrases: Record<string, Phrase> = PHRASES): Array<[id: string, text: string, needs: Needs]> =>
  Object.entries(phrases).filter(([, phrase]) => !(approved ? phrase.registering : phrase.approved))
    .map(([id, { text, outside, ...needs }]) => [id, ((!approved && outside) || text)[locale], needs]);

/** The two that say what to do in danger come from the safety guide, which sends the driver to their
 *  profile. This is what it says to who does not have one yet. */
export const EMERGENCY_OUTSIDE: Text = text(
  'Si hay peligro, pide ayuda de inmediato. Si conduces, detente en un lugar seguro antes de usar el teléfono.\n\nEn Cuba, marca 106 para la policía, 104 para una ambulancia o 105 para los bomberos.',
  'If there is danger, ask for help at once. If you are driving, stop in a safe place before you use the phone.\n\nIn Cuba, dial 106 for the police, 104 for an ambulance or 105 for the fire department.',
  'Se houver perigo, peça ajuda imediatamente. Se estiver dirigindo, pare em um lugar seguro antes de usar o telefone.\n\nEm Cuba, ligue 106 para a polícia, 104 para uma ambulância ou 105 para os bombeiros.',
);

/** The parts of the app that only open with an approved account, as the texts name them. */
const CLOSED: Record<Locale, RegExp> = {
  es: /\b(?:[Pp]erfil|Ayuda|Configuración|[Bb]illetera|Ganancias|[Tt]ransacciones|Referidos|Recargar|Conectarme|[Dd]escon[eé]cta|[Cc]on[eé]ct(?:a|e)|[Ee]n línea|Mis (?:vehículos|viajes|tickets|referidos)|[Cc]ontactos de confianza|Centro de Seguridad|Notificaciones|campana|(?:pantalla|mapa) de inicio|abre TriciCoin|Carga|[Tt]icket|dispositivos|panel del viaje)/,
  en: /\b(?:[Pp]rofile|Help|Settings|[Ww]allet|Earnings|[Tt]ransactions|Referrals|Top up|[Gg]o o(?:n|ff)line|[Oo](?:n|ff)line|My (?:vehicles|trips|tickets|referrals)|[Tt]rusted contacts|Safety Center|Notifications|bell|[Hh]ome (?:screen|map)|open TriciCoin|Cargo|[Tt]icket|devices|trip panel)/,
  pt: /\b(?:[Pp]erfil|Ajuda|Configurações|[Cc]arteira(?! de motorista)|Ganhos|[Tt]ransaç|Indicações|Recarregar|[Oo](?:n|ff)line|Meus (?:veículos|tickets)|Minhas (?:viagens|indicações)|[Cc]ontatos de confiança|Centro de Segurança|Notificações|sino|(?:tela|mapa) inicial|abra TriciCoin|Carga|[Tt]icket|dispositivos|painel da viagem)/,
};
export const needsApproval = (said: string, locale: Locale): boolean => CLOSED[locale].test(said);
/** Which published questions are also for who cannot open the app yet is up to the team, who marks them
 *  in the panel (before_approval, 00800): only those arrive here. This is the net under that, because one
 *  of them can have a step that they cannot take. They read what explains something, and of what says
 *  how to do it in the app, only what is about the registration and nothing else. */
const words = (list: string): RegExp => new RegExp(`(?<!\\p{L})(?:${list})(?!\\p{L})`, 'iu');
const STEP: Record<Locale, RegExp> = {
  es: words('abr(?:e|a|ir)|entr(?:a|e|ar) (?:en|a|al)|v(?:e|é|aya|as|ete) (?:a|al|hasta)|toc(?:a|ar)|toque|(?:puls|presion|seleccion|ingres|desliz|us|cambi)(?:a|e|ar)|haz clic|dir[ií]gete|despl[aá]zate|marca|en la app|ajustes|interruptor|eli(?:ge|ja)|elegir|escog(?:e|er)|escoja|busc(?:a|ar)|busque|acced(?:e|a|er)|pantalla|men[uú]|pestaña|secci[oó]n|bot[oó]n|[ií]cono'),
  en: words('open|tap|press|click|enter|go (?:to|into)|head to|visit|choose|select|find|screen|menu|tab|section|button|icon|swipe|scroll|use|change|switch|in the app|settings'),
  pt: words('abr(?:a|ir)|entr(?:e|ar) (?:em|no|na|nos|nas)|v(?:á|ai) (?:a|ao|à|até|em|para)|toque|tocar|aperte|pressione|clique|escolha|selecione|procure|busque|acesse|tela|menu|aba|seção|botão|ícone|deslize|role|use|mude|altere|marque|no app|ajustes|interruptor'),
};
const LOOK: Record<Locale, RegExp> = {
  es: words('mir(?:a|e|ar)|revis(?:a|e|ar)|consult(?:a|e|ar)|compr(?:ueba|uebe|obar)|verifi(?:ca|que|car)|ver|ves|verás|encuentras'),
  en: words('check|see|review|view|consult|look at|(?:is|are) under'),
  pt: words('confira|conferir|consulte|veja|ver|vê|verá|verifique|olhe|encontra'),
};
const REGISTRATION: Record<Locale, RegExp> = {
  es: words('solicitud|documentos?|archivos?|fotos?|motivo|soporte|registro|datos personales|Abrir Ajustes'),
  en: words('application|documents?|files?|photos?|reason|support|registration|personal (?:data|details)'),
  pt: words('solicitação|documentos?|arquivos?|fotos?|motivo|suporte|cadastro|dados pessoais|Abrir Ajustes'),
};
const DOORS: Record<Locale, RegExp> = {
  es: words('recarg\\p{L}*|billetera|saldo|viajes|veh[ií]culos|env[ií]os|ganancias|referid\\p{L}*|perfil|configuraci[oó]n|historial|movimientos?|transacci\\p{L}*|estrellas'),
  en: words('top.?ups?|recharg\\p{L}*|wallet|balance|trips|vehicles|deliveries|earnings|referrals?|profile|settings|history|transactions?|stars'),
  pt: words('recarg\\p{L}*|recarreg\\p{L}*|carteira(?! de motorista)|saldo|viagens|ve[ií]culos|entregas|ganhos|indicações|perfil|configuraç\\p{L}*|histórico|transaç\\p{L}*|estrelas'),
};
/** Of what the team publishes, whether it sends to a part of the app that is still closed. */
export function leadsNowhere(said: string, locale: Locale): boolean {
  const step = STEP[locale].test(said);
  return needsApproval(said, locale) || (step && !REGISTRATION[locale].test(said)) || ((step || LOOK[locale].test(said)) && DOORS[locale].test(said));
}
/** A guide is about the screens of the app. These have something for who is registering, or suspended. */
export const GUIDES_OUTSIDE: readonly string[] = [
  'ayuda/asistente', 'cuenta/registro', 'cuenta/documentos-del-conductor', 'cuenta/entrar', 'cuenta/invitar', 'inicio/presentacion', 'saldo/recargar',
];
/** What somebody who is registering, or suspended, can follow. The steps go in order: after one they
 *  cannot take, nothing else under the same heading makes sense. */
export function reachable<Line extends readonly [string, string, string | null]>(lines: readonly Line[], locale: Locale, closed = needsApproval): Line[] {
  const shut = new Set<string | null>();
  return lines.filter(([, sentence, heading]) => {
    if (closed(sentence, locale) || (heading && closed(heading, locale))) shut.add(heading);
    return !shut.has(heading);
  });
}

/** What is quoted is one piece, with its own full stops: a text of the screen is not cut in the middle. */
const QUOTED = /«[^»]*»|“[^”]*”/g;
/** Each sentence of a published text, without the numbers of its lists, with the heading it is under. */
function underHeadings(published: string): Array<[sentence: string, heading: string | null]> {
  let heading: string | null = null;
  return published.split('\n')
    .flatMap((line) => line.replace(/^\s*(?:\d+\.|[-•])\s+/, '').replace(QUOTED, (quote) => quote.replaceAll(' ', '\u00A0'))
      .split(/(?<=[.!?…][»”]?) +(?=[\p{Lu}¿¡«"“\d])/u))
    .map((sentence) => sentence.replaceAll('\u00A0', ' ').trim())
    .flatMap((sentence): Array<[string, string | null]> => {
      if (sentence.endsWith(':')) heading = sentence;
      return sentence && !sentence.endsWith(':') ? [[sentence, heading]] : [];
    });
}
export const sentences = (published: string): string[] => underHeadings(published).map(([sentence]) => sentence);
/** [topup.1, "Desde Cuba…", null], [topup.2, …]: how the model is shown them, and how it asks for them. */
export const numbered = (prefix: string, published: string): Array<[id: string, sentence: string, heading: string | null]> =>
  underHeadings(published).map(([sentence, heading], index) => [`${prefix}.${index + 1}`, sentence, heading]);
/** "Si todavía no te aprobaron:" changes what the sentences under it mean, so they are read with it. */
export const isCondition = (heading: string): boolean => /^(?:Si|Cuando|If|When|Se|Quando)\s/.test(heading);
/** For the model: the id, the heading and the sentence. */
export const shown = ([id, sentence, heading]: [id: string, sentence: string, heading: string | null]): string =>
  `${id} ${heading ? `(${heading.slice(0, -1)}) ` : ''}${sentence}`;
