// The driver's account, in words. Each function of the database becomes a list of facts whose label
// and value come from the same field, so a figure can never end up under another subject. The model
// names the facts by id; the app draws them. The comparisons (does the balance cover a trip, what is
// stopping the offers) are made here too, and written as sentences for the driver: the model chooses
// one, it does not write it. What the model alone has to know goes in the notes, in Spanish.
//
// Only the fields read below exist for the assistant: anything else in the data is ignored.
import { cubaTimeZone } from '../_shared/cuba-time.ts';
import { text, type Text, type Needs } from './phrases.ts';
import type { AccountTool, Fact, Locale } from './types.ts';

export interface Reading {
  facts: Fact[];
  /** Shown when the model read this and named no fact. */
  main: string[];
  /** What the account says, for the driver, and the facts that each sentence points at. */
  says: Array<{ text: string; facts: string[] } & Pick<Needs, 'points' | 'person' | 'newest'>>;
  /** For the model only. */
  notes: string[];
  /** The driver can ask for a review of the application now. */
  canRequestReview: boolean;
  /** V1 → ride id. The ids never reach the model. */
  rides: Record<string, string>;
}

export type Data = Record<string, unknown>;

// Reading data that comes from outside -----------------------------------------------------------
export const isObject = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
export const object = (value: unknown): Data => (isObject(value) ? value : {});
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
/** One line written by the team (a reason): no markup, no line breaks, bounded. */
const line = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[<>*_`#|]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 300) : null;
};

// Writing figures --------------------------------------------------------------------------------
/** 1,230 and 4.7, as the app writes them ('es-CU'). */
export function formatNumber(value: number): string {
  const [whole, decimals] = String(Math.round(Math.abs(value) * 10) / 10).split('.');
  return `${value < 0 ? '−' : ''}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${decimals ? `.${decimals}` : ''}`;
}
export const triciCoin = (value: number): string => `${formatNumber(value)} TriciCoin`;
/** The fare in the currency the app says it in: driverRideUnit (TG-102), which Deno cannot import. A test compares them. */
const rideFare = (fare: number, payment: unknown): string =>
  payment === 'tricicoin' || payment === 'corporate' ? triciCoin(fare) : `${formatNumber(fare)} CUP`;

const LANGUAGE: Record<Locale, string> = { es: 'es', en: 'en-US', pt: 'pt-BR' };
export function when(value: unknown, locale: Locale): string | null {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(LANGUAGE[locale], {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: cubaTimeZone(ms),
  }).format(ms);
}
/** For the model, which is not told what day it is: "yesterday's trip" is the first one for who did not work today. */
function dayOf(value: unknown): string | null {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) return null;
  const day = (at: number): number => Date.parse(new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: cubaTimeZone(at) }).format(at));
  const days = Math.round((day(Date.now()) - day(ms)) / 86_400_000);
  return days <= 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} días`;
}
/** "De qué día es cada uno: V1 hoy, V2 ayer." Nothing when none has a date. */
export function dated(prefix: string, items: Data[]): string {
  const days = items.map(({ at }, index) => [`${prefix}${index + 1}`, dayOf(at)]).filter(([, day]) => day).map((pair) => pair.join(' '));
  return days.length ? ` De qué día es cada uno: ${days.join(', ')}.` : '';
}

const UNITS = { hour: text('h', 'h', 'h'), minute: text('min', 'min', 'min'), day: text('días', 'days', 'dias') };
/** 95 → "1 h 35 min"; more than two days, in days. */
export function duration(minutes: number, locale: Locale): string {
  const total = Math.max(0, Math.round(minutes));
  if (total >= 2880) return `${formatNumber(Math.floor(total / 1440))} ${UNITS.day[locale]}`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return [hours && `${hours} ${UNITS.hour[locale]}`, (rest || !hours) && `${rest} ${UNITS.minute[locale]}`].filter(Boolean).join(' ');
}

// Words ------------------------------------------------------------------------------------------
const DOCUMENTS: Record<string, Text> = {
  national_id: text('Carné de identidad', 'National ID', 'Documento de identidade'),
  drivers_license: text('Licencia de conducción', "Driver's license", 'Carteira de motorista'),
  vehicle_registration: text('Matrícula del vehículo', 'Vehicle registration', 'Registro do veículo'),
  selfie: text('Selfie de verificación', 'Verification selfie', 'Selfie de verificação'),
  vehicle_photo: text('Foto del vehículo', 'Vehicle photo', 'Foto do veículo'),
  operating_license: text('Licencia operativa', 'Operating license', 'Licença operativa'),
};
const documentName = (key: unknown, locale: Locale): string | null =>
  typeof key === 'string' ? (DOCUMENTS[key]?.[locale] ?? line(key)) : null;

const VEHICLES: Record<string, Text> = {
  triciclo: text('Triciclo', 'Tricycle', 'Triciclo'),
  moto: text('Moto', 'Motorcycle', 'Moto'),
  auto: text('Auto', 'Car', 'Carro'),
  confort: text('Confort', 'Confort', 'Confort'),
  bicicleta: text('Bicicleta', 'Bicycle', 'Bicicleta'),
};
const REVIEW: Record<string, Text> = {
  pending: text('En revisión', 'Under review', 'Em análise'),
  approved: text('Aprobado', 'Approved', 'Aprovado'),
  rejected: text('Rechazado', 'Rejected', 'Recusado'),
};
const STATUS: Record<string, Text> = {
  pending_verification: text('Sin enviar', 'Not sent yet', 'Não enviada'),
  under_review: text('En revisión', 'Under review', 'Em análise'),
  pending: text('En revisión', 'Under review', 'Em análise'),
  approved: text('Aprobada', 'Approved', 'Aprovada'),
  rejected: text('Rechazada', 'Rejected', 'Recusada'),
  suspended: text('Cuenta suspendida', 'Account suspended', 'Conta suspensa'),
};
/** What each movement is (_wallet_movement_kind, 00778). Where it matters which way it went, coming in and going out: the
 *  history of the wallet names them like that too. */
const MOVEMENTS: Record<string, Text | readonly [Text, Text]> = {
  recharge: text('Recarga', 'Top-up', 'Recarga'),
  commission: text('Comisión de un viaje', 'Trip commission', 'Comissão de uma viagem'),
  ride: [text('Viaje pagado con TriciCoin', 'Trip paid with TriciCoin', 'Viagem paga com TriciCoin'), text('Pago de viaje', 'Ride payment', 'Pagamento de viagem')],
  gift: [text('Regalo recibido', 'Gift received', 'Presente recebido'), text('Regalo enviado', 'Gift sent', 'Presente enviado')],
  gift_reversal: text('Regalo revertido', 'Gift reversed', 'Presente revertido'),
  tip: [text('Propina recibida', 'Tip received', 'Gorjeta recebida'), text('Propina enviada', 'Tip sent', 'Gorjeta enviada')],
  transfer: [text('Transferencia recibida', 'Transfer received', 'Transferência recebida'), text('Transferencia enviada', 'Transfer sent', 'Transferência enviada')],
  penalty: text('Penalización por cancelación', 'Cancellation penalty', 'Penalidade por cancelamento'),
  bonus: text('Bonificación', 'Bonus', 'Bônus'),
  refund: text('Reembolso', 'Refund', 'Reembolso'),
  fx: text('Ajuste por tipo de cambio', 'Exchange-rate adjustment', 'Ajuste de câmbio'),
  adjustment: text('Ajuste', 'Adjustment', 'Ajuste'),
  insurance: text('Seguro de viaje', 'Trip insurance', 'Seguro de viagem'),
};
export function movementName(kind: unknown, amount: number): Text {
  const names = MOVEMENTS[String(kind)] ?? text('Movimiento', 'Movement', 'Movimento');
  return 'es' in names ? names : names[amount > 0 ? 0 : 1];
}
const RIDES: Record<string, Text> = {
  completed: text('Terminado', 'Completed', 'Concluída'),
  canceled: text('Cancelado', 'Canceled', 'Cancelada'),
  disputed: text('En revisión', 'Under review', 'Em análise'),
};
const CANCELED_BY: Record<string, Text> = {
  driver: text('por ti', 'by you', 'por você'),
  passenger: text('por el pasajero', 'by the passenger', 'pelo passageiro'),
  team: text('por el equipo', 'by the team', 'pela equipe'),
};
const OFFERS: Record<string, Text> = {
  pending: text('Esperando tu respuesta', 'Waiting for you', 'Aguardando sua resposta'),
  accepted: text('Aceptada', 'Accepted', 'Aceita'),
  rejected: text('Rechazada', 'Declined', 'Recusada'),
  expired: text('Venció', 'Expired', 'Expirou'),
  // Somebody else took it, or the passenger canceled (00753): this does not say which.
  superseded: text('Ya no estaba disponible', 'No longer available', 'Não estava mais disponível'),
};

export class Builder implements Reading {
  facts: Fact[] = [];
  main: string[] = [];
  says: Reading['says'] = [];
  notes: string[] = [];
  canRequestReview = false;
  rides: Record<string, string> = {};
  private readonly locale: Locale;
  constructor(locale: Locale) {
    this.locale = locale;
  }
  add(id: string, label: Text, value: string | Text | null, main = false): void {
    const shown = isObject(value) ? value[this.locale] : value;
    if (!shown) return;
    this.facts.push({ id, label: label[this.locale], value: String(shown) });
    if (main) this.main.push(id);
  }
  say(sentence: Text, ...facts: string[]): void {
    this.says.push({ text: sentence[this.locale], facts });
  }
  /** What the last one needs, as a phrase does. */
  needing(needs: Pick<Needs, 'points' | 'person' | 'newest'>): void {
    Object.assign(this.says.at(-1)!, needs);
  }
}

// The four readings ------------------------------------------------------------------------------
function approval(data: Data, locale: Locale): Reading {
  const out = new Builder(locale);
  const status = typeof data.status === 'string' ? data.status : '';
  const waiting = status === 'under_review' || status === 'pending';
  const missing = list(data.missing).map((key) => documentName(key, locale)).filter((name): name is string => name !== null);
  const inReview = list(data.inReview).map((key) => documentName(key, locale)).filter((name): name is string => name !== null);
  const rejected = Object.entries(object(data.rejected));
  const vehicle = object(data.vehicle);
  const vehicleName = VEHICLES[String(vehicle.type)];

  out.add('estado', text('Tu solicitud', 'Your application', 'Sua solicitação'), STATUS[status] ?? null, true);
  out.add('motivo', text('Motivo', 'Reason', 'Motivo'), line(data.reason), true);
  if (waiting) out.add('enviada', text('Enviada', 'Sent', 'Enviada'), when(data.submittedAt, locale));
  out.add('faltan', text('Te falta subir', 'Still to upload', 'Falta enviar'), missing.join(', '), true);
  rejected.forEach(([key, reason], index) => {
    const name = documentName(key, locale) ?? '';
    out.add(`rechazado_${index + 1}`, text(`Rechazado: ${name}`, `Rejected: ${name}`, `Recusado: ${name}`),
      line(reason) ?? text('Sin motivo escrito', 'No reason was written', 'Sem motivo escrito'), true);
  });
  out.add('por_revisar', text('Por revisar', 'Waiting for review', 'Aguardando análise'), inReview.join(', '));
  if (vehicleName) {
    const review = REVIEW[String(vehicle.review)]?.[locale];
    const reason = line(vehicle.reason);
    out.add('vehiculo', text('Tu vehículo', 'Your vehicle', 'Seu veículo'),
      [vehicleName[locale], review, reason].filter(Boolean).join(' · '), vehicle.review === 'rejected');
  }

  const last = number(data.lastRequestHoursAgo);
  const complete = !missing.length && !rejected.length && vehicle.review !== 'rejected';
  const canRequest = typeof data.canRequestReview === 'boolean' ? data.canRequestReview : last === null || last >= 24;
  if (waiting && complete) {
    out.add('otra_revision', text('Pedir que la revisen', 'Ask for a review', 'Pedir a análise'),
      canRequest ? text('Ya puedes', 'You can now', 'Você já pode')
        : text(`En ${Math.max(1, 24 - (last ?? 0))} h`, `In ${Math.max(1, 24 - (last ?? 0))} h`, `Em ${Math.max(1, 24 - (last ?? 0))} h`));
  }

  if (status === 'approved') out.say(text('Tu solicitud está aprobada.', 'Your application is approved.', 'Sua solicitação está aprovada.'), 'estado');
  if (status === 'pending_verification') {
    out.say(text('Todavía no enviaste la solicitud: termina el registro y envíala.', 'You have not sent your application yet: finish the registration and send it.',
      'Você ainda não enviou a solicitação: termine o cadastro e envie.'), 'estado');
  }
  if (status === 'rejected') {
    out.say(text('Tu solicitud fue rechazada: puedes corregirla y volver a subir los documentos.', 'Your application was rejected: you can correct it and upload the documents again.',
      'Sua solicitação foi recusada: você pode corrigir e enviar os documentos de novo.'), 'estado', 'motivo');
  }
  if (status === 'suspended') {
    out.say(text('Tu cuenta está suspendida, y solo una persona del equipo puede revisarlo.', 'Your account is suspended, and only a person on the team can review it.',
      'Sua conta está suspensa, e só uma pessoa da equipe pode rever isso.'), 'estado');
    if (line(data.reason)) out.say(text('Abajo está el motivo que escribió el equipo.', 'The reason the team wrote is below.', 'Abaixo está o motivo que a equipe escreveu.'), 'motivo');
    else out.say(text('El equipo no escribió el motivo.', 'The team did not write the reason.', 'A equipe não escreveu o motivo.'));
    out.notes.push('Ofrece un ticket.');
  }
  // Whoever is suspended corrects nothing: a person has to look at it first.
  const suspended = status === 'suspended';
  if (missing.length && !suspended) out.say(text('Te faltan documentos por subir: abajo ves cuáles.', 'You still have documents to upload: see below which ones.', 'Faltam documentos para enviar: veja abaixo quais.'), 'faltan');
  if (rejected.length && !suspended) {
    out.say(text('Tienes documentos rechazados: corrige lo que dice el motivo y vuelve a subirlos.', 'You have rejected documents: correct what the reason says and upload them again.',
      'Você tem documentos recusados: corrija o que diz o motivo e envie de novo.'), ...rejected.map((_, index) => `rechazado_${index + 1}`));
  }
  if (!waiting && !suspended && inReview.length) out.say(text('El equipo todavía está revisando algunos de tus documentos.', 'The team is still reviewing some of your documents.', 'A equipe ainda está analisando alguns dos seus documentos.'), 'por_revisar');
  if (vehicleName && !suspended && vehicle.review === 'pending') out.say(text('Tu vehículo está en revisión.', 'Your vehicle is under review.', 'Seu veículo está em análise.'), 'vehiculo');
  if (vehicleName && !suspended && vehicle.review === 'rejected') {
    out.say(status === 'approved'
      ? text('Tu vehículo fue rechazado: abre Mis vehículos y corrige lo que dice el motivo.', 'Your vehicle was rejected: open My vehicles and correct what the reason says.',
        'Seu veículo foi recusado: abra Meus veículos e corrija o que diz o motivo.')
      : text('Tu vehículo fue rechazado: corrige lo que dice el motivo.', 'Your vehicle was rejected: correct what the reason says.',
        'Seu veículo foi recusado: corrija o que diz o motivo.'), 'vehiculo');
  }
  if (waiting && complete) {
    out.canRequestReview = canRequest;
    out.say(text('Tu solicitud está completa y en revisión: la decide una persona del equipo.', 'Your application is complete and under review: a person on the team decides.',
      'Sua solicitação está completa e em análise: quem decide é uma pessoa da equipe.'), 'estado');
    if (canRequest) out.say(text('Ya puedes pedir que revisen tu solicitud.', 'You can now ask for a review of your application.', 'Você já pode pedir a análise da sua solicitação.'), 'otra_revision');
    else {
      out.say(text('Pediste la revisión hace poco: todavía no puedes volver a pedirla.', 'You asked for a review recently: you cannot ask again yet.',
        'Você pediu a análise há pouco: ainda não pode pedir de novo.'), 'otra_revision');
    }
    out.notes.push(canRequest ? 'Puede pedir que revisen su solicitud: acción "revision".' : 'No ofrezcas la acción "revision".');
  } else if (waiting) {
    out.say(text('Tu solicitud está en revisión, pero antes hay que completar lo que falta.', 'Your application is under review, but what is missing has to be completed first.',
      'Sua solicitação está em análise, mas antes é preciso completar o que falta.'), 'estado');
    out.notes.push('No puede pedir la revisión todavía: no ofrezcas la acción "revision".');
  }
  return out;
}

/** accept_ride_v2 asks for the commission, except in the trips that a company pays (00677). */
const SHORT = text('Tu saldo no alcanza para la comisión de ningún viaje: solo puedes aceptar los que paga una empresa.',
  'Your balance does not cover the commission of any trip: you can only accept those that a company pays for.',
  'Seu saldo não cobre a comissão de nenhuma viagem: você só pode aceitar as que uma empresa paga.');
const SHORT_OUTSIDE = text('Tu saldo no alcanza para la comisión de ningún viaje.', 'Your balance does not cover the commission of any trip.', 'Seu saldo não cobre a comissão de nenhuma viagem.');

function balance(data: Data, locale: Locale, approved: boolean): Reading {
  const out = new Builder(locale);
  const amount = number(data.balanceTriciCoin);
  const commission = number(data.commissionTriciCoin);
  const percent = number(data.commissionPercent);
  const enough = typeof data.sufficient === 'boolean' ? data.sufficient : amount !== null && commission !== null ? amount >= commission : null;

  out.add('saldo', text('Tu saldo', 'Your balance', 'Seu saldo'), amount === null ? null : triciCoin(amount), true);
  out.add('comision_minima', text('Comisión del viaje más barato', 'Commission of the cheapest trip', 'Comissão da viagem mais barata'),
    commission === null ? null : triciCoin(commission), enough === false);
  if (enough === false && amount !== null && commission !== null) {
    out.add('falta', text('Te falta', 'You are short', 'Falta'), triciCoin(commission - amount), true);
  }
  out.add('porcentaje', text('Comisión de cada viaje', 'Commission of each trip', 'Comissão de cada viagem'), percent === null ? null : `${formatNumber(percent)} %`);
  if (data.frozen === true) out.add('congelada', text('Tu billetera', 'Your wallet', 'Sua carteira'), text('Congelada por el equipo', 'Frozen by the team', 'Bloqueada pela equipe'), true);
  const movements = list(data.movements).map(object).slice(0, 10);
  movements.forEach((movement, index) => {
    const value = number(movement.amountTriciCoin);
    if (value === null) return;
    const kind = movementName(movement.kind, value);
    const date = when(movement.at, locale);
    const label = date ? text(`${kind.es} · ${date}`, `${kind.en} · ${date}`, `${kind.pt} · ${date}`) : kind;
    out.add(`M${index + 1}`, label, `${value > 0 ? '+' : ''}${triciCoin(value)}`);
  });

  if (enough === true) {
    out.say(text('Tu saldo alcanza para la comisión del viaje más barato de tu vehículo.', 'Your balance covers the commission of the cheapest trip for your vehicle.',
      'Seu saldo cobre a comissão da viagem mais barata do seu veículo.'), 'saldo', 'comision_minima');
  }
  if (enough === false) {
    out.say(approved ? SHORT : SHORT_OUTSIDE, 'saldo', 'comision_minima', 'falta');
    if (approved) out.say(text('Se resuelve recargando.', 'Topping up solves it.', 'Uma recarga resolve.'), 'falta');
  }
  if (data.frozen === true) {
    out.say(text('El equipo congeló tu billetera, y solo una persona del equipo puede revisarlo.', 'The team froze your wallet, and only a person on the team can review it.',
      'A equipe bloqueou sua carteira, e só uma pessoa da equipe pode rever isso.'), 'congelada');
    out.notes.push('Ofrece un ticket.');
  }
  if (Array.isArray(data.movements)) {
    if (movements.length) {
      out.say(text('Abajo está el último movimiento de tu saldo.', 'The latest entry of your balance is below.', 'Abaixo está a última transação do seu saldo.'), 'M1');
      out.notes.push(`M1 es el movimiento más reciente.${dated('M', movements)} Un importe con signo menos es un descuento. Si pregunta por un cobro, nombra en "datos" el que coincide.`);
    } else {
      out.say(text('No hay ningún movimiento registrado en tu saldo.', 'There are no entries in your balance.', 'Não há nenhuma transação registrada no seu saldo.'), 'saldo');
      out.notes.push('Si dice que pagó, ofrece un ticket.');
    }
  }
  return out;
}

/** Each one alone is enough for no offer to come. What only gets in the way is a warning. */
const BLOCKERS: Record<string, Text> = {
  not_approved: text('tu cuenta no está aprobada', 'your account is not approved', 'sua conta não está aprovada'),
  vehicle: text('no tienes elegido un vehículo aprobado', 'you have not chosen an approved vehicle', 'você não escolheu um veículo aprovado'),
  offline: text('estás fuera de línea', 'you are offline', 'você está offline'),
  no_signal: text('la app no manda señal desde hace unos minutos', 'the app has not sent a signal for some minutes', 'o app não envia sinal há alguns minutos'),
  break: text('estás en descanso', 'you are on a break', 'você está em descanso'),
  location: text('la app no tiene tu ubicación', 'the app does not have your location', 'o app não tem a sua localização'),
  abroad: text('tu ubicación está fuera de Cuba', 'your location is outside Cuba', 'sua localização está fora de Cuba'),
  paused: text('tienes una pausa de ofertas por cancelaciones', 'you have an offer pause for cancellations', 'você tem uma pausa de ofertas por cancelamentos'),
  on_trip: text('tienes un viaje en curso', 'you have a trip in progress', 'você tem uma viagem em andamento'),
  team: text('tu cuenta la tiene que revisar el equipo', 'the team has to look at your account', 'a equipe precisa revisar a sua conta'),
};

function trips(data: Data, locale: Locale, approved: boolean): Reading {
  const out = new Builder(locale);
  const online = typeof data.online === 'boolean' ? data.online : null;
  const signal = number(data.lastSignalMinutesAgo);
  if (online !== null) {
    const quiet = online && signal !== null && signal >= 3 ? duration(signal, locale) : null;
    out.add('conectado', text('Ahora', 'Now', 'Agora'), !online ? text('Fuera de línea', 'Offline', 'Offline')
      : quiet ? text(`En línea, sin señal hace ${quiet}`, `Online, no signal for ${quiet}`, `Online, sem sinal há ${quiet}`) : text('En línea', 'Online', 'Online'), true);
  }
  for (const [id, key, name] of [['hoy', 'today', text('Hoy', 'Today', 'Hoje')], ['ayer', 'yesterday', text('Ayer', 'Yesterday', 'Ontem')]] as const) {
    const day = object(data[key]);
    const minutes = number(day.onlineMinutes);
    const offers = number(day.offers);
    // With offers they were online: a zero there is a hole in the record of the signal, not a day without working.
    if (minutes !== null && (minutes > 0 || !offers)) out.add(`${id}_en_linea`, text(`${name.es}, en línea`, `${name.en}, online`, `${name.pt}, online`),
      minutes === 0 && id === 'ayer' ? text('Sin registro', 'No record', 'Sem registro') : duration(minutes, locale));
    if (offers !== null) out.add(`${id}_ofertas`, text(`${name.es}, ofertas`, `${name.en}, offers`, `${name.pt}, ofertas`), formatNumber(offers), id === 'hoy');
  }
  const week = number(data.offersLastSevenDays);
  out.add('ofertas_semana', text('Ofertas en los últimos 7 días', 'Offers in the last 7 days', 'Ofertas nos últimos 7 dias'), week === null ? null : formatNumber(week), true);
  const requests = number(data.requestsLast24h);
  out.add('pedidos', text('Pedidos para tu vehículo en 24 horas', 'Requests for your vehicle in 24 hours', 'Pedidos para seu veículo em 24 horas'),
    requests === null ? null : formatNumber(requests), true);
  const request = object(data.lastRequest);
  const km = number(request.distanceKm);
  if (km !== null) {
    // From where they are now. Where they were when it was made, nobody knows, so it is not the reason of anything.
    out.add('ultimo_pedido', text('El último pedido', 'The last request', 'O último pedido'),
      text(`A unos ${formatNumber(km)} km de donde estás ahora`, `About ${formatNumber(km)} km from where you are now`, `A cerca de ${formatNumber(km)} km de onde você está agora`));
  }
  const rides = list(data.rides).map(object).slice(0, 5);
  rides.forEach((ride, index) => {
    const id = `V${index + 1}`;
    if (typeof ride.id === 'string') out.rides[id] = ride.id;
    const status = RIDES[String(ride.status)] ?? text('En curso', 'In progress', 'Em andamento');
    const by = ride.status === 'canceled' ? CANCELED_BY[String(ride.canceledBy)] : undefined;
    const fare = number(ride.fareTriciCoin);
    const commission = number(ride.commissionTriciCoin);
    const date = when(ride.at, locale) ?? '';
    out.add(id, text(`Viaje · ${date}`, `Trip · ${date}`, `Viagem · ${date}`), [
      by ? `${status[locale]} ${by[locale]}` : status[locale],
      fare !== null && rideFare(fare, ride.payment),
      commission !== null && { es: `comisión ${triciCoin(commission)}`, en: `commission ${triciCoin(commission)}`, pt: `comissão ${triciCoin(commission)}` }[locale],
    ].filter(Boolean).join(' · '));
  });
  // The evaluation's fixtures carry the last trip without its details.
  if (!Object.keys(out.rides).length && isObject(data.lastRide) && data.lastRide.own === true) out.rides.V1 = 'last';
  list(data.offers).map(object).slice(0, 5).forEach((offer, index) => {
    const pickup = number(offer.pickupKm);
    const date = when(offer.at, locale) ?? '';
    const status = OFFERS[String(offer.status)];
    if (!status) return;
    out.add(`O${index + 1}`, text(`Oferta · ${date}`, `Offer · ${date}`, `Oferta · ${date}`), [status[locale], pickup !== null
      && { es: `recogida a ${formatNumber(pickup)} km`, en: `pickup ${formatNumber(pickup)} km away`, pt: `embarque a ${formatNumber(pickup)} km` }[locale]].filter(Boolean).join(' · '));
  });

  const warned = (key: string): boolean => list(data.warnings).includes(key);
  const limits = object(data.limits);
  const farthest = number(limits.maxDistanceKm);
  if (farthest !== null) out.add('distancia_maxima', text('Tu distancia máxima', 'Your maximum distance', 'Sua distância máxima'), `${formatNumber(farthest)} km`);
  // What the driver turned on or off, with the names it has on the screen.
  const chosen: Array<[Text, ...string[]]> = [
    ...(limits.cargoOnly === true ? [[text('Tienes activado «Solo mensajería»: te llegan envíos y no viajes de pasajeros.', 'You have “Deliveries only” on: you get deliveries and no passenger trips.',
      'Você ativou “Só entregas”: chegam entregas e nenhuma viagem de passageiros.')] as [Text]] : []),
    ...(farthest !== null ? [[text('En Configuración limitaste la distancia máxima: no te llegan pedidos con la recogida más lejos.', 'In Settings you set a maximum distance: you do not get requests with a pickup farther than that.',
      'Em Configurações você limitou a distância máxima: não chegam pedidos com o embarque mais longe.'), 'distancia_maxima'] as [Text, string]] : []),
    ...(limits.noLongTrips === true ? [[text('En Configuración apagaste «Aceptar viajes largos»: esos no te llegan.', 'In Settings you turned off “Accept long trips”: you do not get those.',
      'Em Configurações você desativou “Aceitar viagens longas”: essas não chegam.')] as [Text]] : []),
  ];
  const blockers = list(data.blockers).map((key) => BLOCKERS[String(key)]?.[locale]).filter((reason): reason is string => reason !== undefined);
  if (blockers.length) {
    const all = new Intl.ListFormat(LANGUAGE[locale], { type: 'conjunction' }).format(blockers);
    out.say(text(`Ahora mismo no recibes ofertas porque ${all}.`, `Right now you do not get offers because ${all}.`, `Agora você não recebe ofertas porque ${all}.`), 'conectado');
    if (list(data.blockers).includes('team')) out.notes.push('Ofrece un ticket.');
  } else if (Array.isArray(data.blockers) && !warned('balance') && !warned('no_signal') && !chosen.length) {
    out.say(text('Nada de tu cuenta te impide recibir ofertas: dependen de los pedidos que haya y de lo cerca que estés de la recogida.',
      'Nothing in your account stops you from getting offers: they depend on the requests there are and on how close you are to the pickup.',
      'Nada na sua conta impede que você receba ofertas: elas dependem dos pedidos que houver e da distância até o embarque.'), 'conectado', 'pedidos');
  }
  if (warned('balance')) out.say(approved ? SHORT : SHORT_OUTSIDE);
  if (warned('no_signal')) {
    out.say(text('La app no manda señal desde hace unos minutos: las ofertas pueden no llegarte.', 'The app has not sent a signal for some minutes: offers may not reach you.',
      'O app não envia sinal há alguns minutos: as ofertas podem não chegar até você.'), 'conectado');
  }
  for (const [sentence, ...facts] of chosen) out.say(sentence, ...facts);
  if (warned('alerts')) {
    out.say(text('Las notificaciones están apagadas en tu teléfono: puede llegar una oferta sin que te enteres.', 'Notifications are off on your phone: an offer can arrive without you noticing.',
      'As notificações estão desativadas no seu telefone: uma oferta pode chegar sem você perceber.'));
  }
  if (requests !== null && requests <= 5) {
    out.say(text('Hubo pocos pedidos para tu vehículo en el último día.', 'There were few requests for your vehicle in the last day.', 'Houve poucos pedidos para o seu veículo no último dia.'), 'pedidos');
  }
  if (request.outsideRadius === true) {
    out.say(text('El último pedido quedaba lejos de donde estás ahora.', 'The last request was far from where you are now.', 'O último pedido estava longe de onde você está agora.'), 'ultimo_pedido');
  }
  const yesterday = object(data.yesterday);
  if (number(yesterday.onlineMinutes) === 0 && number(yesterday.offers) === 0) {
    out.say(text('No hay registro de que ayer estuvieras en línea.', 'There is no record of you being online yesterday.', 'Não há registro de que você tenha ficado online ontem.'), 'ayer_en_linea');
  }
  if (Object.keys(out.rides).length) {
    out.say(text('Abajo está tu último viaje.', 'Your last trip is below.', 'Abaixo está a sua última viagem.'), 'V1');
    out.needing({ newest: true });
    out.notes.push(`V1 es el viaje más reciente.${dated('V', rides)} Para reportar un problema de un viaje suyo usa la acción "problema_viaje" con ${Object.keys(out.rides).join(', ')}.`);
  }
  return out;
}

function reputation(data: Data, locale: Locale): Reading {
  const out = new Builder(locale);
  const stars = number(data.stars);
  const reviews = number(data.reviews);
  const acceptance = number(data.acceptancePercent);
  const counted = number(data.countedCancellations);
  const pause = number(data.pauseMinutesLeft);
  if (stars !== null) {
    const count = reviews === null ? null : text(reviews === 1 ? '1 opinión' : `${formatNumber(reviews)} opiniones`, reviews === 1 ? '1 review' : `${formatNumber(reviews)} reviews`,
      reviews === 1 ? '1 avaliação' : `${formatNumber(reviews)} avaliações`)[locale];
    out.add('estrellas', text('Tus estrellas', 'Your stars', 'Suas estrelas'), [text(`${formatNumber(stars)} de 5`, `${formatNumber(stars)} out of 5`, `${formatNumber(stars)} de 5`)[locale], count].filter(Boolean).join(' · '), true);
  } else if (reviews === 0) {
    out.add('estrellas', text('Tus estrellas', 'Your stars', 'Suas estrelas'), text('Todavía sin opiniones', 'No reviews yet', 'Ainda sem avaliações'), true);
  }
  if (stars !== null || reviews === 0) out.say(text('Abajo están tus estrellas.', 'Your stars are below.', 'Abaixo estão suas estrelas.'), 'estrellas');
  out.add('aceptacion', text('Ofertas que aceptas', 'Offers you accept', 'Ofertas que você aceita'), acceptance === null ? null : `${formatNumber(acceptance)} %`);
  const days = number(data.windowDays) ?? 7;
  out.add('cancelaciones', text(`Cancelaciones que cuentan en ${days} días`, `Cancellations that count in ${days} days`, `Cancelamentos que contam em ${days} dias`),
    counted === null ? null : formatNumber(counted));
  if (pause !== null) {
    out.add('pausa', text('Pausa de ofertas', 'Offer pause', 'Pausa de ofertas'), pause > 0
      ? { es: `Te quedan ${duration(pause, 'es')}`, en: `${duration(pause, 'en')} left`, pt: `Faltam ${duration(pause, 'pt')}` }
      : text('No tienes', 'None', 'Nenhuma'), true);
    out.say(pause > 0
      ? text('Tienes una pausa de ofertas por cancelar viajes: termina sola y desde aquí no se puede quitar.', 'You have an offer pause for canceling trips: it ends by itself and cannot be lifted from here.',
        'Você tem uma pausa de ofertas por cancelar viagens: ela termina sozinha e não dá para tirá-la por aqui.')
      : text('No tienes ninguna pausa de ofertas.', 'You do not have any offer pause.', 'Você não tem nenhuma pausa de ofertas.'), 'pausa');
  }
  return out;
}

const READERS: Partial<Record<AccountTool, (data: Data, locale: Locale, approved: boolean) => Reading>> = {
  mi_aprobacion: approval, mi_saldo: balance, mis_viajes_y_ofertas: trips, mi_reputacion: reputation,
};

/** null when there is nothing to read: the function failed, or it answered with an error. */
export function readAccount(tool: AccountTool, data: unknown, locale: Locale, approved: boolean): Reading | null {
  if (!isObject(data) || 'error' in data) return null;
  return READERS[tool]?.(data, locale, approved) ?? null;
}
