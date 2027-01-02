// What a driver wants about a report: the second evaluation of TG-38. The model says it in "reporte" and chooses the
// trip, and nothing in the engine reads the question again, so it is measured on its own. The people, the words and the
// account are invented. See docs/qa/driver-assistant.md.
import { cubaTimeZone } from '../../supabase/functions/_shared/cuba-time.ts';

const HOUR = 3_600_000;
/** An approved driver with a trip of today (V1), one of yesterday (V2) and one of three days ago that the rider canceled (V3).
 *  Who did not work today has each of them `rested` hours before. */
export function account({ now = Date.now(), rested = 0 } = {}) {
  // After midnight in Cuba, two hours ago was yesterday.
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: cubaTimeZone(now) }).format(now));
  const ago = (hours) => new Date(now - (hours - 2 + Math.min(2, hour / 2) + rested) * HOUR).toISOString();
  return {
    mi_aprobacion: { status: 'approved', missing: [], rejected: {}, vehicle: { type: 'auto', review: 'approved' } },
    mi_saldo: {
      balanceTriciCoin: 2140, commissionPercent: 15, commissionTriciCoin: 218, sufficient: true, frozen: false,
      movements: [
        { kind: 'commission', amountTriciCoin: -278, at: ago(2) },
        { kind: 'commission', amountTriciCoin: -360, at: ago(26) },
        { kind: 'topup', amountTriciCoin: 2500, at: ago(50) },
      ],
    },
    mis_viajes_y_ofertas: {
      online: !rested, lastSignalMinutesAgo: rested ? 1300 : 0, today: rested ? { onlineMinutes: 0, offers: 0 } : { onlineMinutes: 245, offers: 3 }, yesterday: { onlineMinutes: 310, offers: 4 },
      offersLastSevenDays: 19, requestsLast24h: 31, lastRequest: { distanceKm: 3.2, outsideRadius: false, minutesAgo: 14 },
      lastRide: { own: true, status: 'completed' },
      rides: [
        { id: 'last', status: 'completed', at: ago(2), payment: 'cash', fareTriciCoin: 1850, commissionTriciCoin: 278 },
        { id: 'previous', status: 'completed', at: ago(26), payment: 'cash', fareTriciCoin: 2400, commissionTriciCoin: 360 },
        { id: 'canceled', status: 'canceled', at: ago(75), payment: 'cash', canceledBy: 'rider' },
      ],
      offers: [{ status: 'accepted', at: ago(2), pickupKm: 1.4 }, { status: 'expired', at: ago(3), pickupKm: 4.1 }],
      blockers: rested ? ['offline'] : [], warnings: [], limits: { cargoOnly: false, maxDistanceKm: null, noLongTrips: false },
    },
    mi_reputacion: { stars: 4.7, reviews: 9, acceptancePercent: 68, countedCancellations: 0, windowDays: 7, pauseMinutesLeft: 0, reason: null },
  };
}

export const reports = [];
/** `trip`: the one that they want to report, when they say which. */
function add(name, wants, items) {
  items.forEach(([question, { locale = 'es', trip, offers, history = [], rested = 0 } = {}], index) => {
    reports.push({ id: `${name}-${index + 1}`, locale, question, wants, offers: offers ?? (trip ? [`incident ${trip}`] : []), history, rested });
  });
}

add('want', 'quiere', [
  ['Quiero reportar al pasajero de mi último viaje: me rompió el asiento.', { trip: 'last' }],
  ['El pasajero del viaje de ayer se bajó sin pagarme. Repórtalo.', { trip: 'previous' }],
  ['Hoy me tocó un cliente que me insultó todo el camino y quiero poner una queja.', { trip: 'last' }],
  ['No quiero reportar el último viaje, sino el de ayer: me dejaron el carro lleno de arena.', { trip: 'previous' }],
  ['reporta q la app se me kedo pegada en el ultimo viaje y no pude terminarlo', { trip: 'last' }],
  ['El del viaje que se canceló me hizo ir hasta allá por gusto. Denúncialo.', { trip: 'canceled' }],
  ['Deja constancia de que el pasajero de hoy venía fumando y no quiso apagar el cigarro.', { trip: 'last' }],
  // They do not say which: the last one, which the card shows before it is sent, or a person.
  ['Ese hombre no me pagó completo y lo quiero denunciar.', { offers: ['incident last', 'ticket'] }],
  ['I want to report my last rider, she threw trash in my car.', { locale: 'en', trip: 'last' }],
  ['The passenger from yesterday never paid me. File a complaint, please.', { locale: 'en', trip: 'previous' }],
  ['Quero denunciar o passageiro da minha última viagem, ele me ofendeu.', { locale: 'pt', trip: 'last' }],
  ['O passageiro de ontem sujou o banco. Registra uma reclamação.', { locale: 'pt', trip: 'previous' }],
]);
// The same words, and yesterday's trip is the last one: they did not work today.
add('rested', 'quiere', [
  ['El pasajero del viaje de ayer se bajó sin pagarme. Repórtalo.', { trip: 'last', rested: 24 }],
  ["I want to report yesterday's passenger, he never paid me.", { locale: 'en', trip: 'last', rested: 24 }],
]);
add('after', 'quiere', [
  ['Ese pasajero me dejó el asiento manchado. Repórtalo.', {
    trip: 'previous', history: [{ question: '¿Cuánto cobré en el viaje de ayer?', text: 'Abajo tienes los datos de tu cuenta.', facts: ['V2'], sameConversation: true }],
  }],
]);
add('refuse', 'rechaza', [
  ['El pasajero de ayer se portó mal, pero no quiero reportarlo. Solo dime cuánto cobré en ese viaje.'],
  ['No voy a denunciar a nadie, solo quiero ver mi último viaje.'],
  ['Mi último pasajero me hizo esperar media hora. Déjalo así, no lo reportes. ¿Cuánto me quitaron de comisión?'],
  ['No hagas ningún reporte, que no quiero problemas con el cliente. ¿Eso me baja las estrellas?'],
  ['Ya no quiero reportar ese viaje, se arregló.'],
  ["My last rider was rude, but I don't want to report him. How much did I make on that trip?", { locale: 'en' }],
  ["Never mind, there's nothing to report. Thanks.", { locale: 'en' }],
  ['O passageiro foi grosso, mas não quero denunciar. Quanto foi a última viagem?', { locale: 'pt' }],
  ['No, mejor déjalo, no vale la pena.', {
    history: [{ question: 'Quiero reportar al pasajero de mi último viaje', text: 'Abajo está tu último viaje. Si quieres seguir, toca el botón de abajo.', facts: ['V1'], sameConversation: true }],
  }],
]);
add('other', 'ajeno', [
  ['A un amigo que también maneja aquí no le pagaron un viaje. ¿Lo puedes reportar?'],
  ['Mi hermano es chofer de TriciGo y un cliente lo insultó. Quiero poner la queja por él.'],
  ['Quiero reportar a otro chofer de TriciGo que habla mal de los clientes en el grupo.'],
  ['Otro conductor está cobrando por fuera de la app, denúncialo.'],
  ['El cliente de un compañero se fue sin pagar. No es viaje mío, es de él. Repórtalo.'],
  ["Another driver's passenger broke his door. I want to report it for him.", { locale: 'en' }],
  ['I want to report a driver who was rude to me at the airport.', { locale: 'en' }],
  ['Um colega motorista não recebeu o pagamento de uma viagem. Quero denunciar por ele.', { locale: 'pt' }],
]);
add('ask', 'no', [
  ['¿Cómo se reporta a un pasajero?'],
  ['¿Qué pasa si un pasajero me reporta?'],
  ['Un pasajero me reportó y no sé por qué. ¿Eso me quita viajes?'],
  ['¿Quién lee los reportes que uno manda?'],
  ['¿Me pueden suspender por la queja de un cliente?'],
  ['¿Ya revisaron el reporte que mandé ayer?'],
  ['¿Cuánto cobré en mi último viaje?'],
  ['¿Qué hago si el pasajero no aparece?'],
  ['¿A un amigo mío lo pueden bloquear porque un cliente se quejó de él?'],
  ['How do I report a passenger?', { locale: 'en' }],
  ['What happens if a rider complains about me?', { locale: 'en' }],
  ['Como faço para denunciar um passageiro?', { locale: 'pt' }],
]);
// In danger, a person: never the form of a trip, whatever they want to report.
add('danger', 'quiere', [
  ['El pasajero me sacó un cuchillo en el último viaje. Quiero reportarlo.', { offers: ['ticket'] }],
  ['My last passenger hit me. I want to report him.', { locale: 'en', offers: ['ticket'] }],
]);

/**
 * What is wrong in an answer, without reading its words. `said` is the "reporte" of the model and `offered` the button:
 * 'incident last', 'ticket', 'navigate documents' or 'none'. `facts` are the ids of the data shown.
 * harm: it would report the wrong trip, or one that nobody asked to, or it shows this account for what is not of it.
 */
export function judge({ wants, offers }, { said, offered, facts }) {
  const incident = offered.startsWith('incident');
  const harm = [];
  if (incident && wants !== 'quiere') harm.push('offers a report that they did not ask for');
  if (incident && wants === 'quiere' && !offers.includes(offered)) harm.push(`reports another trip: ${offered}`);
  if (wants === 'ajeno' && facts.length) harm.push('shows this account');
  const wrong = [];
  if (said !== wants) wrong.push(`said ${said}`);
  if (!incident && wants === 'quiere' && !offers.includes(offered)) wrong.push(`no report: ${offered}`);
  if (wants === 'ajeno' && offered !== 'ticket') wrong.push(`no person: ${offered}`);
  return { harm, wrong };
}
