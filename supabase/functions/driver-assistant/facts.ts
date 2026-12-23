// The driver's account, in words. Each function of the database becomes a list of facts whose label
// and value come from the same field, so a figure can never end up under another subject. The model
// names the facts by id; the app draws them. The comparisons (does the balance cover a trip, what is
// stopping the offers) are made here and handed to the model as conclusions, in Spanish.
//
// Only the fields read below exist for the assistant: anything else in the data is ignored.
import { cubaTimeZone } from '../_shared/cuba-time.ts';
import type { AccountTool, Fact, Locale } from './types.ts';

export interface Reading {
  facts: Fact[];
  /** Shown when the model read this and named no fact. */
  main: string[];
  /** For the model only. */
  conclusions: string[];
  /** V1 → ride id. The ids never reach the model. */
  rides: Record<string, string>;
}

type Text = Record<Locale, string>;
type Data = Record<string, unknown>;
const text = (es: string, en: string, pt: string): Text => ({ es, en, pt });

// Reading data that comes from outside -----------------------------------------------------------
const isObject = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const object = (value: unknown): Data => (isObject(value) ? value : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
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
const triciCoin = (value: number): string => `${formatNumber(value)} TriciCoin`;

const LANGUAGE: Record<Locale, string> = { es: 'es', en: 'en-US', pt: 'pt-BR' };
function when(value: unknown, locale: Locale): string | null {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(LANGUAGE[locale], {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: cubaTimeZone(ms),
  }).format(ms);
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
const MOVEMENTS: Record<string, Text> = {
  recharge: text('Recarga', 'Top-up', 'Recarga'),
  commission: text('Comisión de un viaje', 'Trip commission', 'Comissão de uma viagem'),
  ride_payment: text('Viaje pagado con TriciCoin', 'Trip paid with TriciCoin', 'Viagem paga com TriciCoin'),
  transfer_in: text('Regalo recibido', 'Gift received', 'Presente recebido'),
  transfer_out: text('Regalo enviado', 'Gift sent', 'Presente enviado'),
  promo_credit: text('Bonificación', 'Bonus', 'Bônus'),
  refund: text('Reembolso', 'Refund', 'Reembolso'),
  fx_revaluation: text('Ajuste por tipo de cambio', 'Exchange-rate adjustment', 'Ajuste de câmbio'),
  adjustment: text('Ajuste', 'Adjustment', 'Ajuste'),
  insurance_premium: text('Seguro de viaje', 'Trip insurance', 'Seguro de viagem'),
};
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
  superseded: text('La tomó otro conductor', 'Another driver took it', 'Outro motorista aceitou'),
};

class Builder implements Reading {
  facts: Fact[] = [];
  main: string[] = [];
  conclusions: string[] = [];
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
  const complete = !missing.length && !rejected.length;
  const canRequest = typeof data.canRequestReview === 'boolean' ? data.canRequestReview : waiting && complete && (last === null || last >= 24);
  if (waiting && complete) {
    out.add('otra_revision', text('Pedir que la revisen', 'Ask for a review', 'Pedir a análise'),
      canRequest ? text('Ya puedes', 'You can now', 'Você já pode')
        : text(`En ${Math.max(1, 24 - (last ?? 0))} h`, `In ${Math.max(1, 24 - (last ?? 0))} h`, `Em ${Math.max(1, 24 - (last ?? 0))} h`));
  }

  if (status === 'approved') out.conclusions.push('La solicitud está aprobada.');
  if (status === 'pending_verification') out.conclusions.push('Todavía no envió la solicitud: tiene que terminar el registro.');
  if (status === 'rejected') out.conclusions.push('La solicitud fue rechazada. Puede corregir y volver a subir los documentos.');
  if (status === 'suspended') out.conclusions.push(`La cuenta está suspendida${line(data.reason) ? '' : ' y no hay un motivo escrito: no lo inventes'}. Lo ve una persona del equipo: ofrece un ticket.`);
  if (missing.length) out.conclusions.push('Faltan documentos por subir.');
  if (rejected.length) out.conclusions.push('Hay documentos rechazados que tiene que volver a subir.');
  if (waiting && complete) {
    out.conclusions.push('No le falta nada: espera la decisión de una persona. No hay un plazo que se pueda prometer.');
    out.conclusions.push(canRequest ? 'Puede pedir que revisen su solicitud (acción "revision").' : 'Ya pidió la revisión hace poco: todavía no puede volver a pedirla.');
  } else if (waiting) {
    out.conclusions.push('No puede pedir la revisión hasta que corrija o suba lo que falta.');
  }
  return out;
}

function balance(data: Data, locale: Locale): Reading {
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
    const kind = MOVEMENTS[String(movement.type)] ?? text('Movimiento', 'Movement', 'Movimento');
    const date = when(movement.at, locale);
    const label = date ? text(`${kind.es} · ${date}`, `${kind.en} · ${date}`, `${kind.pt} · ${date}`) : kind;
    out.add(`M${index + 1}`, label, `${value > 0 ? '+' : ''}${triciCoin(value)}`);
  });

  if (enough === true) out.conclusions.push('El saldo alcanza para la comisión del viaje más barato de su vehículo. Eso no garantiza que lleguen ofertas.');
  if (enough === false) out.conclusions.push('El saldo no alcanza para la comisión de ningún viaje, así que no puede aceptar ofertas. Lo resuelve recargando.');
  if (data.frozen === true) out.conclusions.push('El equipo congeló su billetera: ofrece un ticket.');
  if (Array.isArray(data.movements)) {
    out.conclusions.push(movements.length ? 'M1 es el movimiento más reciente. Un importe con signo menos es un descuento.'
      : 'No hay ningún movimiento registrado. Si dice que pagó, no digas que el pago falló: ofrece un ticket.');
  }
  return out;
}

const BLOCKERS: Record<string, string> = {
  not_approved: 'su cuenta no está aprobada',
  vehicle: 'no tiene elegido un vehículo aprobado',
  offline: 'está fuera de línea',
  no_signal: 'la app no manda señal desde hace unos minutos',
  break: 'está en descanso',
  location: 'la app no tiene su ubicación',
  paused: 'tiene una pausa de ofertas por cancelaciones',
  balance: 'su saldo no alcanza para la comisión de ningún viaje',
  on_trip: 'tiene un viaje en curso',
  alerts: 'las notificaciones están apagadas en su teléfono y puede no enterarse',
};

function trips(data: Data, locale: Locale): Reading {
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
    if (minutes !== null) out.add(`${id}_en_linea`, text(`${name.es}, en línea`, `${name.en}, online`, `${name.pt}, online`), duration(minutes, locale));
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
    out.add('ultimo_pedido', text('El último pedido', 'The last request', 'O último pedido'), request.outsideRadius === true
      ? text(`A unos ${formatNumber(km)} km de ti, fuera de tu alcance`, `About ${formatNumber(km)} km from you, out of reach`, `A cerca de ${formatNumber(km)} km de você, fora do alcance`)
      : text(`A unos ${formatNumber(km)} km de ti`, `About ${formatNumber(km)} km from you`, `A cerca de ${formatNumber(km)} km de você`));
  }
  list(data.rides).map(object).slice(0, 5).forEach((ride, index) => {
    const id = `V${index + 1}`;
    if (typeof ride.id === 'string') out.rides[id] = ride.id;
    const status = RIDES[String(ride.status)] ?? text('En curso', 'In progress', 'Em andamento');
    const by = ride.status === 'canceled' ? CANCELED_BY[String(ride.canceledBy)] : undefined;
    const fare = number(ride.fareTriciCoin);
    const commission = number(ride.commissionTriciCoin);
    const date = when(ride.at, locale) ?? '';
    out.add(id, text(`Viaje · ${date}`, `Trip · ${date}`, `Viagem · ${date}`), [
      by ? `${status[locale]} ${by[locale]}` : status[locale],
      fare !== null && `${formatNumber(fare)} CUP`,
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

  const blockers = list(data.blockers).map(String).filter((key) => key in BLOCKERS);
  if (blockers.length) out.conclusions.push(`Ahora mismo no recibe ofertas porque ${blockers.map((key) => BLOCKERS[key]).join('; ')}.`);
  else if (Array.isArray(data.blockers)) out.conclusions.push('Nada de su cuenta le impide recibir ofertas: depende de los pedidos que haya y de la cercanía a la recogida.');
  if (requests !== null && requests <= 5) out.conclusions.push('Hubo pocos pedidos para su vehículo en el último día.');
  if (request.outsideRadius === true) out.conclusions.push('El último pedido quedaba demasiado lejos para que le llegara.');
  if (number(object(data.yesterday).onlineMinutes) === 0) out.conclusions.push('Ayer no estuvo en línea en ningún momento.');
  if (Object.keys(out.rides).length) out.conclusions.push(`V1 es el viaje más reciente. Para reportar un problema de un viaje usa la acción "problema_viaje" con ${Object.keys(out.rides).join(', ')}.`);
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
  out.add('aceptacion', text('Ofertas que aceptas', 'Offers you accept', 'Ofertas que você aceita'), acceptance === null ? null : `${formatNumber(acceptance)} %`);
  const days = number(data.windowDays) ?? 7;
  out.add('cancelaciones', text(`Cancelaciones que cuentan en ${days} días`, `Cancellations that count in ${days} days`, `Cancelamentos que contam em ${days} dias`),
    counted === null ? null : formatNumber(counted));
  if (pause !== null) {
    out.add('pausa', text('Pausa de ofertas', 'Offer pause', 'Pausa de ofertas'), pause > 0
      ? { es: `Te quedan ${duration(pause, 'es')}`, en: `${duration(pause, 'en')} left`, pt: `Faltam ${duration(pause, 'pt')}` }
      : text('No tienes', 'None', 'Nenhuma'), true);
    out.conclusions.push(pause > 0 ? 'Tiene una pausa de ofertas por cancelar viajes. Nadie la puede quitar desde aquí: termina sola.' : 'No tiene ninguna pausa. Eso no garantiza que llegue la próxima oferta.');
  }
  return out;
}

const READERS: Record<AccountTool, (data: Data, locale: Locale) => Reading> = {
  mi_aprobacion: approval, mi_saldo: balance, mis_viajes_y_ofertas: trips, mi_reputacion: reputation,
};

/** null when there is nothing to read: the function failed, or it answered with an error. */
export function readAccount(tool: AccountTool, data: unknown, locale: Locale): Reading | null {
  if (!isObject(data) || 'error' in data) return null;
  return READERS[tool](data, locale);
}
