// What travels between the pieces of the driver assistant. See docs/runbooks/driver-assistant.md.
export type Locale = 'es' | 'en' | 'pt';
export const LOCALES: readonly Locale[] = ['es', 'en', 'pt'];

export type Character = 'pancho' | 'yani' | 'rafa' | 'mariela';
export const CHARACTERS: readonly Character[] = ['pancho', 'yani', 'rafa', 'mariela'];

/** The app that asks. Each one has its pack: what it can read, say and offer. */
export type Audience = 'driver' | 'rider';
/** The four of the passenger app, in La Parada. */
export type RiderCharacter = 'nena' | 'yoel' | 'keyla' | 'chago';
export const RIDER_CHARACTERS: readonly RiderCharacter[] = ['nena', 'yoel', 'keyla', 'chago'];
/** Who speaks: one of the four of each app, or the passenger app itself when nobody was chosen. */
export type Voice = Character | RiderCharacter | 'tricigo';

/** The readings of the account of who asks. They take no arguments. */
export type AccountTool = 'mi_aprobacion' | 'mi_saldo' | 'mis_viajes_y_ofertas' | 'mi_reputacion' | 'mis_viajes';
export const ACCOUNT_TOOLS: readonly AccountTool[] = ['mi_aprobacion', 'mi_saldo', 'mis_viajes_y_ofertas', 'mi_reputacion'];

/** A figure or a state of the account, written by code: the label and the value come from the same field. */
export interface Fact {
  id: string;
  label: string;
  value: string;
  /** The trip it is, so that the passenger app opens it with a tap. Never sent to the model. */
  rideId?: string;
}

/** The official text an answer leans on: a published question or a driver guide, as it was published. */
export interface Source {
  id: string;
  title: string;
  text: string;
}

export type Mood = 'normal' | 'glad' | 'serious';
export type AssistantScreen = 'recharge' | 'documents' | 'vehicles' | 'connect' | 'wallet' | 'trips' | 'book';

/** What the app offers under an answer. Nothing happens until the driver taps it. */
export type Action =
  | { type: 'navigate'; screen: AssistantScreen }
  /** With the trip it is about, when there is one: only in the passenger app. */
  | { type: 'ticket'; rideId?: string }
  /** Opens one of their trips. Only in the passenger app. */
  | { type: 'ride'; rideId: string }
  /** The price of a trip, that the app works out. Places in the passenger's own words, and an hour of Cuba.
   *  `unclear`: they said it and it cannot be used, so the app asks instead of taking "here" and "now". */
  | { type: 'quote'; from: string | null; to: string | null; when: string | null; unclear: ('from' | 'to' | 'when')[] }
  | { type: 'review' }
  | { type: 'incident'; rideId: string };

export interface Answer {
  text: string;
  /** The same without what it says about the button or the price below, for when there is none: the card was sent or left aside,
   *  or the answer is an old one. Empty when it said nothing else; absent when it does not talk about a button. */
  withoutButton?: string;
  mood: Mood;
  facts: Fact[];
  source: Source | null;
  action: Action | null;
}

export interface PublishedQuestion {
  topic: string;
  question: string;
  answer: string;
  /** Other ways to ask it, in Spanish, that the team wrote in the panel. */
  alternates?: string[];
}

/** An earlier turn: the words, and which facts were shown, never their figures. */
export interface PastTurn {
  question: string;
  text: string;
  facts: string[];
  sameConversation: boolean;
}
