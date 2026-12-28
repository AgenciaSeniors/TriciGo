// What travels between the pieces of the driver assistant. See docs/runbooks/driver-assistant.md.
export type Locale = 'es' | 'en' | 'pt';
export const LOCALES: readonly Locale[] = ['es', 'en', 'pt'];

export type Character = 'pancho' | 'yani' | 'rafa' | 'mariela';
export const CHARACTERS: readonly Character[] = ['pancho', 'yani', 'rafa', 'mariela'];

/** The four readings of the driver's own account. They take no arguments. */
export type AccountTool = 'mi_aprobacion' | 'mi_saldo' | 'mis_viajes_y_ofertas' | 'mi_reputacion';
export const ACCOUNT_TOOLS: readonly AccountTool[] = ['mi_aprobacion', 'mi_saldo', 'mis_viajes_y_ofertas', 'mi_reputacion'];

/** A figure or a state of the account, written by code: the label and the value come from the same field. */
export interface Fact {
  id: string;
  label: string;
  value: string;
}

/** The official text an answer leans on: a published question or a driver guide, as it was published. */
export interface Source {
  id: string;
  title: string;
  text: string;
}

export type Mood = 'normal' | 'glad' | 'serious';
export type AssistantScreen = 'recharge' | 'documents' | 'vehicles' | 'connect';

/** What the app offers under an answer. Nothing happens until the driver taps it. */
export type Action =
  | { type: 'navigate'; screen: AssistantScreen }
  | { type: 'ticket' }
  | { type: 'review' }
  | { type: 'incident'; rideId: string };

export interface Answer {
  text: string;
  /** The same without what it says about the button below, for when there is none: the card was sent or left aside,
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
