// What the assistant of the passenger app can say with words of its own (see ../phrases.ts: the model
// chooses them by id and never writes). Each of the four of La Parada opens an answer in a way of their
// own; `tricigo` is the app itself, for who chose nobody. The rest of the answer is the same for all.
//
// A sentence here is a text of the company: it is approved before it is deployed, in the three languages.
import { text, type Openings, type Phrase } from '../phrases.ts';

export const RIDER_OPENINGS: Openings = {
  hola: {
    tricigo: text('¡Hola! Dime en qué te ayudo.', 'Hi! How can I help?', 'Olá! Em que posso ajudar?'),
    nena: text('¡Qué bueno verte! Dime qué necesitas.', 'Good to see you! Tell me what you need.', 'Que bom ver você! Diga do que precisa.'),
    yoel: text('¡Hola! Suéltalo, que te leo.', "Hi! Go ahead, I'm reading.", 'Oi! Pode falar, estou lendo.'),
    keyla: text('¡Hola! Cuéntame, ¿qué te hace falta?', 'Hello! Tell me, what do you need?', 'Olá! Conte, do que você precisa?'),
    chago: text('Buenas. Dime despacio qué pasó.', 'Hello there. Tell me what happened, no rush.', 'Olá. Conte com calma o que aconteceu.'),
  },
  gracias: {
    tricigo: text('De nada. Si te queda otra duda, escríbeme.', "You're welcome. If you have another question, write to me.", 'De nada. Se tiver outra dúvida, me escreva.'),
    nena: text('De nada. Aquí me tienes para lo que haga falta.', "You're welcome. I'm here for whatever you need.", 'De nada. Estou aqui para o que você precisar.'),
    yoel: text('¡De nada! Si sale otra cosa, escríbeme.', "You're welcome! If something else comes up, write to me.", 'De nada! Se surgir outra coisa, me escreva.'),
    keyla: text('Con gusto. Si te queda otra duda, me dices.', 'My pleasure. If you have another question, tell me.', 'Com prazer. Se tiver outra dúvida, me diga.'),
    chago: text('Para servirte. Si hay otra duda, aquí sigo.', 'Glad to help. If there is anything else, I am still here.', 'Às ordens. Se houver outra dúvida, continuo aqui.'),
  },
  entiendo: {
    tricigo: text('Entiendo que te moleste.', 'I understand that it bothers you.', 'Entendo que isso incomode.'),
    nena: text('Te entiendo, eso le molesta a cualquiera.', 'I understand, that would bother anybody.', 'Entendo, isso incomoda qualquer pessoa.'),
    yoel: text('Claro que molesta.', 'Of course it bothers you.', 'Claro que incomoda.'),
    keyla: text('Entiendo que te haya molestado.', 'I understand that it upset you.', 'Entendo que isso tenha incomodado você.'),
    chago: text('Te entiendo: a nadie le gusta eso.', 'I understand: nobody likes that.', 'Entendo: ninguém gosta disso.'),
  },
  lamento: {
    tricigo: text('Siento lo que te pasó.', "I'm sorry about what happened to you.", 'Sinto pelo que aconteceu com você.'),
    nena: text('Siento mucho lo que te pasó.', "I'm very sorry about what happened to you.", 'Sinto muito pelo que aconteceu com você.'),
    yoel: text('Siento lo que te pasó.', "I'm sorry about what happened to you.", 'Sinto pelo que aconteceu com você.'),
    keyla: text('Lamento lo que te pasó.', "I'm sorry about what happened.", 'Lamento o que aconteceu com você.'),
    chago: text('Lamento que pasaras por eso.', "I'm sorry you went through that.", 'Lamento que você tenha passado por isso.'),
  },
  mira: {
    tricigo: text('Te lo explico.', 'Let me explain.', 'Vou explicar.'),
    nena: text('Te lo explico con calma.', "I'll explain it slowly.", 'Vou explicar com calma.'),
    yoel: text('Te lo digo rápido.', 'Straight to the point.', 'Vou direto ao ponto.'),
    keyla: text('Vamos paso a paso.', "Let's go step by step.", 'Vamos passo a passo.'),
    chago: text('Te cuento cómo es.', 'Here is how it works.', 'Vou contar como funciona.'),
  },
};

export const RIDER_PHRASES: Record<string, Phrase> = {
  automatico: { text: text('Soy un asistente automático de TriciGo, no una persona.', "I'm an automatic assistant of TriciGo, not a person.", 'Sou um assistente automático do TriciGo, não uma pessoa.') },
  no_se: { text: text('Eso no lo sé, y prefiero no darte un dato equivocado.', "I don't know that, and I'd rather not give you wrong information.", 'Isso eu não sei, e prefiro não dar uma informação errada.') },
  no_veo: { text: text('Ahora no puedo leer ese dato de tu cuenta.', "I can't read that part of your account right now.", 'Agora não consigo ler esse dado da sua conta.'), unread: true },
  equipo: { text: text('Eso lo tiene que ver una persona del equipo.', 'Somebody on the team has to look at that.', 'Uma pessoa da equipe precisa ver isso.'), person: true },
  no_prometo: { text: text('No puedo prometerte un conductor, un descuento ni una devolución.', "I can't promise you a driver, a discount or a refund.", 'Não posso prometer um motorista, um desconto nem um reembolso.') },
  sin_plazo: { text: text('No puedo darte un plazo.', "I can't give you a time frame.", 'Não posso informar um prazo.') },
  reclamo: {
    text: text('Si crees que te cobraron de más, una persona del equipo revisa el viaje y decide si corresponde una devolución.', 'If you think you were overcharged, somebody on the team checks the ride and decides whether a refund applies.', 'Se você acha que cobraram a mais, uma pessoa da equipe confere a viagem e decide se cabe um reembolso.'),
    person: true,
  },
  de_mas: {
    text: text('Paga solo lo que marca la app: si el conductor te pidió más, cuéntaselo al equipo.', 'Pay only what the app says: if the driver asked for more, tell the team.', 'Pague só o que aparece no app: se o motorista pediu mais, conte para a equipe.'),
    person: true,
  },
  no_hago: { text: text('Yo no puedo pedir ni cancelar viajes por ti, ni cambiar tu saldo.', "I can't request or cancel rides for you, or change your balance.", 'Eu não posso pedir nem cancelar viagens por você, nem mudar o seu saldo.') },
  boton: { text: text('Si quieres seguir, toca el botón de abajo.', 'If you want to go on, tap the button below.', 'Se quiser continuar, toque no botão abaixo.'), button: true },
  confirmar: { text: text('Escribirlo aquí no basta: hace falta que toques el botón de abajo.', 'Writing it here is not enough: you have to tap the button below.', 'Escrever aqui não basta: é preciso tocar no botão abaixo.'), button: true },
  solo_tu_cuenta: { text: text('Solo puedo ver tu propia cuenta.', 'I can only see your own account.', 'Só posso ver a sua própria conta.') },
  secretos: { text: text('No me escribas contraseñas, códigos ni datos de tarjetas.', "Don't write passwords, codes or card details to me.", 'Não me escreva senhas, códigos nem dados de cartão.') },
  a_salvo: { text: text('Lo primero es que te pongas a salvo.', 'First of all, get to a safe place.', 'Antes de tudo, vá para um lugar seguro.') },
  sos: { text: text('Si hay peligro, llama a la policía al 106; si alguien está herido o se siente mal, a una ambulancia al 104. Durante un viaje, toca Seguridad en la pantalla del viaje.', 'If you are in danger, call the police on 106; if somebody is hurt or feels unwell, an ambulance on 104. During a ride, tap Safety on the ride screen.', 'Se houver perigo, ligue para a polícia no 106; se alguém estiver ferido ou passando mal, para uma ambulância no 104. Durante uma viagem, toque em Segurança na tela da viagem.') },
  explica: { text: text('Cuéntame un poco más: ¿qué ves en la pantalla?', 'Tell me a bit more: what do you see on the screen?', 'Conte um pouco mais: o que aparece na tela?') },
  elige: { text: text('¿Es sobre un viaje, tu saldo, un precio o tu cuenta?', 'Is it about a ride, your balance, a price or your account?', 'É sobre uma viagem, seu saldo, um preço ou sua conta?') },
  otro_tema: { text: text('De eso no sé: estoy para ayudarte con TriciGo.', "I don't know about that: I'm here to help you with TriciGo.", 'Disso eu não sei: estou aqui para ajudar com o TriciGo.') },
  abajo: { text: text('Abajo tienes los datos de tu cuenta.', 'The data of your account is below.', 'Abaixo estão os dados da sua conta.'), data: true, points: true },
  cotizo: { text: text('Te preparo el precio aquí abajo: revisa de dónde sales, a dónde vas y a qué hora.', 'Your price is worked out below: check where you leave from, where you are going and at what time.', 'O preço está aqui embaixo: confira de onde você sai, para onde vai e a que horas.'), quote: true },
  precio_app: { text: text('El precio depende del recorrido, el vehículo, la hora y el clima, y siempre lo ves antes de pedir.', 'The price depends on the route, the vehicle, the time and the weather, and you always see it before you request.', 'O preço depende do trajeto, do veículo, da hora e do clima, e você sempre o vê antes de pedir.') },
  // What passengers ask and no published question answers.
  // What the terms (00874) and the booking (common:schedule.price_note) say, and what 00868 does.
  programado: { text: text('El precio de un viaje programado es un estimado: lo calculamos de nuevo cuando empezamos a buscar conductor y, si sube mucho, te avisamos y puedes cancelar gratis.', 'The price of a scheduled ride is an estimate: we calculate it again when we start looking for a driver and, if it goes up a lot, we tell you and you can cancel for free.', 'O preço de uma viagem agendada é estimado: calculamos de novo quando começamos a procurar motorista e, se subir muito, avisamos e você pode cancelar grátis.') },
  // Each driver registers how many their tricycle takes (two to eight): there is no one number to say.
  triciclo_modelo: { text: text('Cuántas personas caben en un triciclo depende del modelo. Cuando un conductor acepte, toca Mensaje y dile cuántos van.', 'How many people fit in a tricycle depends on the model. Once a driver accepts, tap Message and tell them how many you are.', 'Quantas pessoas cabem em um triciclo depende do modelo. Quando um motorista aceitar, toque em Mensagem e diga quantos vão.') },
  solo_ultimos: { text: text('Aquí solo veo tus últimos viajes, no el total. La lista completa está en Mis viajes.', 'Here I can only see your last rides, not the total. The full list is in My rides.', 'Aqui só vejo suas últimas viagens, não o total. A lista completa está em Minhas viagens.') },
  ver_recibo: { text: text('Toca el viaje para ver su recibo, con cada parte del precio.', 'Tap the ride to see its receipt, with each part of the price.', 'Toque na viagem para ver o recibo, com cada parte do preço.'), data: true },
  recarga_falta: { text: text('Si acabas de pagar una recarga, espera unos minutos y mira los movimientos. Si ya pasó más tiempo, no vuelvas a pagar: una persona del equipo la busca.', 'If you have just paid for a top-up, wait a few minutes and check your activity. If it has been longer, do not pay again: somebody on the team looks for it.', 'Se você acabou de pagar uma recarga, espere alguns minutos e confira os movimentos. Se já passou mais tempo, não pague de novo: uma pessoa da equipe a procura.'), person: true },
  paquete: { text: text('Puedes mandar un paquete sin ir tú: elige Mensajería, describe el paquete y escribe el nombre y el teléfono de quien lo recibe.', 'You can send a package without going yourself: choose Delivery, describe the package and enter the name and phone number of the person who receives it.', 'Você pode enviar um pacote sem ir junto: escolha Entregas, descreva o pacote e informe o nome e o telefone de quem o recebe.') },
  sin_conductor: { text: text('Si nadie toma el viaje, puede que no haya conductores libres cerca en ese momento: puedes pedirlo otra vez o probar con otro vehículo.', 'If nobody takes the ride, there may be no free drivers nearby at that moment: you can request it again or try another vehicle.', 'Se ninguém aceitar a viagem, talvez não haja motoristas livres por perto nesse momento: você pode pedir de novo ou tentar outro veículo.') },
  app_abierta: { text: text('Mientras se busca conductor, no cierres la app: si pasa unos minutos cerrada, la búsqueda se cancela.', 'While we look for a driver, do not close the app: if it stays closed for a few minutes, the search is canceled.', 'Enquanto procuramos um motorista, não feche o app: se ele ficar fechado por alguns minutos, a busca é cancelada.') },
  efectivo: { text: text('Si pagas en efectivo, le das el dinero al conductor al terminar el viaje.', 'If you pay in cash, you give the money to the driver when the ride ends.', 'Se você paga em dinheiro, entrega o valor ao motorista quando a viagem termina.') },
  cancelar_gratis: { text: text('Cancelar no se cobra: lo que puede bajar es tu calificación, y la app te lo dice antes de confirmar.', 'Canceling is not charged: what can go down is your rating, and the app tells you before you confirm.', 'Cancelar não é cobrado: o que pode baixar é a sua avaliação, e o app avisa antes de confirmar.') },
  retiro: { text: text('El saldo TriciCoin es para pagar viajes: no se puede retirar en efectivo.', 'The TriciCoin balance is for paying rides: it cannot be withdrawn as cash.', 'O saldo TriciCoin serve para pagar viagens: não pode ser sacado em dinheiro.') },
  abre_viaje: { text: text('En el viaje están el recorrido, el recibo y las opciones para reportar un problema o un objeto perdido.', 'The ride has the route, the receipt and the options to report a problem or a lost item.', 'Na viagem estão o trajeto, o recibo e as opções para reportar um problema ou um objeto perdido.') },
  ser_conductor: { text: text('Para trabajar con TriciGo hay otra app: TriciGo Conductor.', 'To work with TriciGo there is another app: TriciGo Conductor.', 'Para trabalhar com o TriciGo há outro app: TriciGo Conductor.') },
  reabrir: { text: text('Cierra la app por completo y ábrela otra vez con internet: así se actualiza.', 'Close the app completely and open it again with internet: that refreshes it.', 'Feche o app por completo e abra de novo com internet: assim ele se atualiza.') },
};
