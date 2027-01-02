// The passenger's account, in words (see ../facts.ts: the label and the value of a figure come from the
// same field, and the sentences are ours). Only the fields read below exist for the assistant. No place
// and no person: assistant_my_rides (00886) does not send them, and the app draws the route of a trip
// with the passenger's own session.
import { Builder, dated, formatNumber, list, movementName, number, object, triciCoin, when, type Data, type Reading } from '../facts.ts';
import { text, type Text } from '../phrases.ts';
import type { AccountTool, Locale } from '../types.ts';

const VEHICLES: Record<string, Text> = {
  triciclo_basico: text('Triciclo', 'Tricycle', 'Triciclo'),
  triciclo_premium: text('Triciclo Premium', 'Premium tricycle', 'Triciclo Premium'),
  triciclo_cargo: text('Triciclo de carga', 'Cargo tricycle', 'Triciclo de carga'),
  moto_standard: text('Moto', 'Motorcycle', 'Moto'),
  moto_deportiva: text('Moto Deportiva', 'Sport motorcycle', 'Moto Esportiva'),
  auto_standard: text('Auto', 'Car', 'Carro'),
  auto_confort: text('Confort', 'Comfort', 'Confort'),
  bicicleta_envio: text('Bicicleta', 'Bicycle', 'Bicicleta'),
};
const STATUS: Record<string, Text> = {
  searching: text('Buscando conductor', 'Looking for a driver', 'Procurando motorista'),
  accepted: text('Conductor asignado', 'Driver assigned', 'Motorista designado'),
  driver_en_route: text('El conductor va en camino', 'The driver is on the way', 'O motorista está a caminho'),
  arrived_at_pickup: text('El conductor llegó a la recogida', 'The driver is at the pickup', 'O motorista chegou ao embarque'),
  in_progress: text('En camino al destino', 'On the way to the destination', 'A caminho do destino'),
  arrived_at_destination: text('En el destino', 'At the destination', 'No destino'),
  completed: text('Terminado', 'Finished', 'Concluída'),
  canceled: text('Cancelado', 'Canceled', 'Cancelada'),
  disputed: text('En revisión', 'Under review', 'Em análise'),
};
const CANCELED_BY: Record<string, Text> = {
  you: text('por ti', 'by you', 'por você'),
  driver: text('por el conductor', 'by the driver', 'pelo motorista'),
  business: text('por el negocio', 'by the business', 'pelo negócio'),
  team: text('por el equipo de TriciGo', 'by the TriciGo team', 'pela equipe do TriciGo'),
};
const PAID: Record<string, Text> = {
  cash: text('En efectivo', 'In cash', 'Em dinheiro'),
  tricicoin: text('Con TriciCoin', 'With TriciCoin', 'Com TriciCoin'),
  mixed: text('Una parte con TriciCoin', 'Partly with TriciCoin', 'Uma parte com TriciCoin'),
  corporate: text('Lo paga la empresa', 'Paid by the company', 'Pago pela empresa'),
};
/** Why a trip was canceled: the sentences of the app (common:cancel_reason), which a test compares. */
export const REASONS: Record<string, Text> = {
  changed_plans: text('Cambio de planes', 'Change of plans', 'Mudança de planos'),
  driver_delay: text('El conductor se demoraba', 'The driver was running late', 'O motorista estava demorando'),
  wrong_price: text('El precio no era el esperado', 'The price was not what was expected', 'O preço não era o esperado'),
  other: text('Otro motivo', 'Other reason', 'Outro motivo'),
  too_far: text('La recogida estaba muy lejos', 'The pickup was too far', 'O embarque estava muito longe'),
  accepted_by_mistake: text('El conductor aceptó por error', 'The driver accepted by mistake', 'O motorista aceitou por engano'),
  rider_asked: text('El pasajero pidió cancelar', 'The passenger asked to cancel', 'O passageiro pediu para cancelar'),
  cant_find_rider: text('El conductor no encontró al pasajero o la dirección', 'The driver could not find the passenger or the address', 'O motorista não encontrou o passageiro ou o endereço'),
  no_show: text('El pasajero no apareció', 'The passenger did not show up', 'O passageiro não apareceu'),
  passenger_gone: text('El pasajero ya no estaba', 'The passenger was no longer there', 'O passageiro já não estava'),
  breakdown: text('Avería del vehículo', 'Vehicle breakdown', 'Pane no veículo'),
  safety: text('Por seguridad', 'For safety reasons', 'Por segurança'),
  emergency: text('Emergencia', 'Emergency', 'Emergência'),
  searching_abandoned: text('La búsqueda se canceló porque la app o la página estuvo cerrada o sin conexión unos minutos', 'The search was canceled because the app or the page was closed or offline for a few minutes', 'A busca foi cancelada porque o app ou a página ficaram fechados ou sem conexão por alguns minutos'),
  searching_abandoned_scheduled: text('El viaje programado se canceló porque ningún conductor lo tomó a tiempo', 'The scheduled ride was canceled because no driver took it in time', 'A viagem agendada foi cancelada porque nenhum motorista a aceitou a tempo'),
  stale_pre_pickup_auto_canceled: text('Se canceló porque el conductor tardó demasiado en llegar a la recogida', 'Canceled because the driver took too long to reach the pickup', 'Cancelada porque o motorista demorou demais para chegar ao embarque'),
  stale_arrived_pickup_no_pickup: text('Se canceló porque el viaje no empezó después de que el conductor llegó', 'Canceled because the ride did not start after the driver arrived', 'Cancelada porque a viagem não começou depois que o motorista chegou'),
  stale_in_progress_auto_canceled: text('Se canceló porque el viaje llevaba demasiadas horas en curso', 'Canceled because the ride had been in progress for too many hours', 'Cancelada porque a viagem estava em andamento havia horas demais'),
  stale_destination_not_completed: text('Se canceló porque el viaje no se cerró al llegar al destino', 'Canceled because the ride was not closed at the destination', 'Cancelada porque a viagem não foi encerrada ao chegar ao destino'),
  no_drivers_available: text('Ningún conductor tomó el viaje', 'No driver took the ride', 'Nenhum motorista aceitou a viagem'),
  no_drivers_accepted: text('Ningún conductor tomó el viaje', 'No driver took the ride', 'Nenhum motorista aceitou a viagem'),
  search_timeout: text('Ningún conductor tomó el viaje', 'No driver took the ride', 'Nenhum motorista aceitou a viagem'),
  auto_canceled_no_drivers_after_5min: text('Ningún conductor tomó el viaje', 'No driver took the ride', 'Nenhum motorista aceitou a viagem'),
  admin_cancel: text('Cancelado por el equipo de TriciGo', 'Canceled by the TriciGo team', 'Cancelada pela equipe da TriciGo'),
  company_no_longer_pays: text('La empresa dejó de pagar el viaje', 'The company stopped paying for the ride', 'A empresa deixou de pagar a viagem'),
  business_canceled: text('El negocio canceló el envío', 'The business canceled the shipment', 'O negócio cancelou o envio'),
  business_search_expired: text('Ningún conductor tomó el envío a tiempo', 'No driver took the shipment in time', 'Nenhum motorista aceitou o envio a tempo'),
  scheduled_price_rose: text('Cancelado porque subió el precio del viaje programado', 'Canceled because the scheduled ride price increased', 'Cancelado porque o preço da viagem agendada subiu'),
  rider_canceled: text('Cancelado por el pasajero', 'Canceled by the passenger', 'Cancelada pelo passageiro'),
  moto_deportiva_fallback: text('Se cambió a Moto', 'Switched to Moto', 'Trocada por Moto'),
  delivery_details_failed: text('No se pudieron guardar los datos del envío', 'The delivery details could not be saved', 'Não foi possível salvar os dados da entrega'),
  passenger_no_show: text('El pasajero no apareció', 'The passenger did not show up', 'O passageiro não apareceu'),
  user_canceled: text('Cancelado por el pasajero', 'Canceled by the passenger', 'Cancelada pelo passageiro'),
};

/** The amount in the currency the passenger app says it in: formatRideAmount (TG-102), which Deno cannot import. A test compares them. */
const rideAmount = (ride: Data, amount: number): string =>
  ride.payment === 'tricicoin' && ride.split !== true ? triciCoin(amount) : `${formatNumber(amount)} CUP`;

function rides(data: Data, locale: Locale): Reading {
  const out = new Builder(locale);
  const active = list(data.active).map(object);
  const scheduled = list(data.scheduled).map(object);
  const finished = list(data.finished).map(object);

  const add = (letter: string, ride: Data, index: number): string => {
    const id = `${letter}${index + 1}`;
    if (typeof ride.id === 'string') out.rides[id] = ride.id;
    const date = when(ride.at, locale) ?? '';
    const planned = letter === 'P';
    const name = ride.delivery === true ? text('Envío', 'Delivery', 'Entrega')
      : planned ? text('Viaje programado', 'Scheduled trip', 'Viagem agendada')
        : ride.forOther === true ? text('Viaje para otra persona', 'Trip for somebody else', 'Viagem para outra pessoa') : text('Viaje', 'Trip', 'Viagem');
    const status = STATUS[String(ride.status)]?.[locale];
    const by = ride.status === 'canceled' ? CANCELED_BY[String(ride.canceledBy)]?.[locale] : undefined;
    const amount = number(ride.amount);
    const estimated = ride.charge === 'estimated';
    out.add(id, text(`${name.es} · ${date}`, `${name.en} · ${date}`, `${name.pt} · ${date}`), [
      VEHICLES[String(ride.vehicle)]?.[locale],
      planned ? null : by ? `${status} ${by}` : status,
      amount !== null && ride.charge !== 'not_charged' && `${rideAmount(ride, amount)}${estimated ? { es: ' (estimado)', en: ' (estimate)', pt: ' (estimado)' }[locale] : ''}`,
      ride.charge === 'charged' && PAID[String(ride.payment)]?.[locale],
    ].filter(Boolean).join(' · '));
    if (out.rides[id]) out.facts.at(-1)!.rideId = out.rides[id];
    return id;
  };

  const going = active.map((ride, index) => add('A', ride, index));
  const next = scheduled.map((ride, index) => add('P', ride, index));
  const past = finished.map((ride, index) => add('V', ride, index));
  out.main.push(...(going.length ? going : past.slice(0, 1)));

  if (!going.length && !next.length && !past.length) {
    out.say(text('Todavía no tienes viajes.', 'You do not have any trips yet.', 'Você ainda não tem viagens.'));
    return out;
  }
  if (going.length) out.say(text('Abajo están tus viajes en curso.', 'Your trips in progress are below.', 'Abaixo estão suas viagens em andamento.'), ...going);
  else out.say(text('Ahora no tienes ningún viaje en curso.', 'You have no trip in progress right now.', 'Agora você não tem nenhuma viagem em andamento.'));
  if (next.length) out.say(text('Abajo está tu próximo viaje programado.', 'Your next scheduled trip is below.', 'Abaixo está a sua próxima viagem agendada.'), ...next);
  else out.say(text('No tienes viajes programados.', 'You have no scheduled trips.', 'Você não tem viagens agendadas.'));
  if (past.length) out.say(text('Abajo están tus últimos viajes.', 'Your last trips are below.', 'Abaixo estão suas últimas viagens.'), ...past);

  // The reasons are shown apart from the trips: with two of them, each one says whose it is.
  const reasonOf = (ride: Data): Text | undefined => {
    const known = typeof ride.reason === 'string' ? ride.reason : '';
    return ride.status === 'canceled' ? REASONS[known === 'searching_abandoned' && ride.scheduled === true ? 'searching_abandoned_scheduled' : known] : undefined;
  };
  const several = finished.filter(reasonOf).length > 1;
  // Each canceled one says it in its own sentence: "¿por qué se canceló el de ayer?" can be any of them.
  finished.forEach((ride, index) => {
    if (ride.status !== 'canceled') return;
    const id = past[index]!;
    const reason = reasonOf(ride);
    const date = when(ride.at, locale) ?? '';
    const whose = several ? ` · ${date}` : '';
    if (reason) out.add(`motivo_${id}`, text(`Motivo${whose}`, `Reason${whose}`, `Motivo${whose}`), reason);
    const who = {
      you: text('lo cancelaste tú', 'you canceled it', 'foi cancelada por você'),
      driver: text('lo canceló el conductor', 'the driver canceled it', 'foi cancelada pelo motorista'),
      business: text('lo canceló el negocio', 'the business canceled it', 'foi cancelada pelo negócio'),
      team: text('lo canceló el equipo de TriciGo', 'the TriciGo team canceled it', 'foi cancelada pela equipe do TriciGo'),
    }[String(ride.canceledBy)] ?? text('se canceló', 'it was canceled', 'foi cancelada');
    const paid = ride.charge === 'cancellation_fee'
      ? text('se cobró una tarifa de cancelación', 'a cancellation fee was charged', 'foi cobrada uma taxa de cancelamento')
      : text('no se cobró nada', 'nothing was charged', 'nada foi cobrado');
    out.say(text(`El viaje del ${date} ${who.es}, y ${paid.es}.`, `The trip of ${date}: ${who.en}, and ${paid.en}.`, `A viagem de ${date} ${who.pt}, e ${paid.pt}.`), id, ...(reason ? [`motivo_${id}`] : []));
  });
  out.notes.push(`Los viajes van del más nuevo al más viejo: A son los que están en curso, P los programados y V los que terminaron. Para abrir uno, acción "abrir_viaje"; para una queja de uno, "ticket". Di cuál en "viaje": ${Object.keys(out.rides).join(', ')}.${dated('V', finished)}`);
  return out;
}

function wallet(data: Data, locale: Locale): Reading {
  const out = new Builder(locale);
  const amount = number(data.balanceTriciCoin);
  out.add('saldo', text('Tu saldo', 'Your balance', 'Seu saldo'), amount === null ? null : triciCoin(amount), true);
  const movements = list(data.movements).map(object).slice(0, 10);
  let recharge: string | null = null;
  const ids = movements.flatMap((movement, index) => {
    const net = number(movement.amountTriciCoin);
    if (net === null) return [];
    const id = `M${index + 1}`;
    const name = movementName(movement.kind, net);
    const date = when(movement.at, locale) ?? '';
    out.add(id, text(`${name.es} · ${date}`, `${name.en} · ${date}`, `${name.pt} · ${date}`), `${net > 0 ? '+' : ''}${triciCoin(net)}`);
    if (movement.kind === 'recharge' && recharge === null) recharge = id;
    return [id];
  });

  if (data.frozen === true) {
    out.say(text('Tu saldo está congelado, y solo una persona del equipo puede revisarlo.', 'Your balance is frozen, and only a person on the team can review it.', 'Seu saldo está congelado, e só uma pessoa da equipe pode rever isso.'), 'saldo');
    out.notes.push('Ofrece un ticket.');
  }
  if (amount) {
    out.say(text('Abajo está tu saldo.', 'Your balance is below.', 'Abaixo está o seu saldo.'), 'saldo');
    out.needing({ points: true });
  } else if (amount === 0) out.say(text('Ahora no tienes saldo TriciCoin.', 'You have no TriciCoin balance right now.', 'Agora você não tem saldo TriciCoin.'), 'saldo');
  if (!ids.length) {
    out.say(text('Todavía no tienes movimientos.', 'You have no activity yet.', 'Você ainda não tem movimentos.'));
    return out;
  }
  if (dated('M', movements)) out.notes.push(dated('M', movements).trim());
  out.say(text('Abajo están tus últimos movimientos.', 'Your last movements are below.', 'Abaixo estão seus últimos movimentos.'), ...ids);
  out.needing({ points: true });
  // Who asks for one is usually missing one: the button of a person is there.
  if (recharge) out.say(text('Abajo está tu última recarga.', 'Your last top-up is below.', 'Abaixo está a sua última recarga.'), recharge);
  else out.say(text('Entre tus últimos movimientos no hay ninguna recarga.', 'There is no top-up among your last movements.', 'Entre seus últimos movimentos não há nenhuma recarga.'));
  out.needing(recharge ? { points: true, person: true } : { person: true });
  return out;
}

const READERS: Partial<Record<AccountTool, (data: Data, locale: Locale) => Reading>> = { mis_viajes: rides, mi_saldo: wallet };

/** null when there is nothing to read: the function failed, or it answered with an error. */
export function readRiderAccount(tool: AccountTool, data: unknown, locale: Locale): Reading | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data) || 'error' in data) return null;
  return READERS[tool]?.(data as Data, locale) ?? null;
}
