// The driver assistant (TG-38): what the app, the panel and the Edge Function driver-assistant share.
// The function keeps its own copy (supabase/functions/driver-assistant/types.ts): Deno does not import
// this package.

export type AssistantCharacter = 'pancho' | 'yani' | 'rafa' | 'mariela';
export type AssistantLocale = 'es' | 'en' | 'pt';
export type AssistantMood = 'normal' | 'glad' | 'serious';
export type AssistantScreen = 'recharge' | 'documents' | 'vehicles' | 'connect';

/** A figure or a state of the account, written by code. */
export interface AssistantFact {
  id: string;
  label: string;
  value: string;
}

/** The official text behind an answer. */
export interface AssistantSource {
  id: string;
  title: string;
  text: string;
}

/** An offer: nothing happens until the driver taps it. */
export type AssistantAction =
  | { type: 'navigate'; screen: AssistantScreen }
  | { type: 'ticket' }
  | { type: 'review' }
  | { type: 'incident'; rideId: string };

export interface AssistantAnswer {
  text: string;
  /** The same without what it says about the button below, for when there is none: the card was sent or left aside,
   *  or the answer is an old one. Empty when it said nothing else; absent when it does not talk about a button. */
  withoutButton?: string;
  mood: AssistantMood;
  facts: AssistantFact[];
  source: AssistantSource | null;
  action: AssistantAction | null;
}

export type AssistantProposalOutcome = 'confirmed' | 'cancelled';

export interface AssistantTurn {
  id: string;
  question: string;
  answer: AssistantAnswer;
  helped: boolean | null;
  proposalOutcome: AssistantProposalOutcome | null;
  at: string;
}

/** assistant_my_approval() (00801). */
export interface AssistantApproval {
  status: 'pending_verification' | 'under_review' | 'approved' | 'rejected' | 'suspended';
  reason: string | null;
  submittedAt: string | null;
  vehicle: { type: string; review: string; reason: string | null } | null;
  missing: string[];
  inReview: string[];
  /** Document type → the reason the team wrote. */
  rejected: Record<string, string>;
  lastRequestHoursAgo: number | null;
  canRequestReview: boolean;
}

/** assistant_my_balance(). */
export interface AssistantBalance {
  balanceTriciCoin: number;
  commissionPercent: number;
  /** The commission of the cheapest trip of the driver's vehicle; null without a vehicle. */
  commissionTriciCoin: number | null;
  sufficient: boolean | null;
  frozen: boolean;
}

/** assistant_my_trips(): the part the greeting reads. */
export interface AssistantTrips {
  online: boolean;
  /** null until it is known for which vehicle. */
  requestsLast24h: number | null;
  rides: Array<{
    id: string; status: string; at: string; fareTriciCoin: number | null; commissionTriciCoin: number | null;
    /** rides.payment_method: the currency its amounts are read in (driverRideUnit). */
    payment: string | null;
    /** What it left the driver, as Ganancias says it; null when nobody knows. */
    netTriciCoin: number | null;
  }>;
  /** Each one stops the offers by itself. */
  blockers: string[];
  /** The offers come, and these get in the way: balance, no_signal, alerts. */
  warnings: string[];
}

/** assistant_my_reputation(): the part the greeting reads. */
export interface AssistantReputation {
  pauseMinutesLeft: number;
}

export interface AssistantFacts {
  firstName: string | null;
  approval: AssistantApproval | null;
  balance: AssistantBalance | null;
  trips: AssistantTrips | null;
  reputation: AssistantReputation | null;
}

export interface AssistantConversation {
  id: string;
  character: AssistantCharacter;
  turns: AssistantTurn[];
}

/** get_my_assistant(). */
export type MyAssistant =
  | { available: false; reason: 'off' | 'not_driver' | 'month_cap' | 'provider' }
  | ({ available: true; reason: null; limit: number; remaining: number } & Partial<AssistantFacts> & { conversation?: AssistantConversation | null });

/** What driver-assistant answers. */
export type AssistantReply =
  /** `closed`: it is the last answer. The provider turned the key away, and somebody in danger is answered all the same. */
  | { status: 'ok'; turnId: string; conversationId: string; remaining: number | null; answer: AssistantAnswer; closed?: true }
  | { status: 'daily_limit'; limit: number }
  | { status: 'busy' }
  | { status: 'off' }
  | { status: 'unavailable' };

/** One question of the driver's Help, in one language. */
export interface SupportFaq {
  topic: string;
  question: string;
  answer: string;
}

/** The same, as the panel edits it (support_faqs, 00800). */
export interface SupportFaqDraft {
  question_es: string;
  answer_es: string;
  question_en: string;
  answer_en: string;
  question_pt: string;
  answer_pt: string;
  /** Other ways to ask it, in Spanish. */
  alternates: string[];
  sort_order: number;
  is_active: boolean;
  /** The assistant also uses it with who is registering, or suspended. */
  before_approval: boolean;
}
export interface PanelSupportFaq extends SupportFaqDraft {
  audience: 'driver';
  topic: string;
  revision: number;
  updated_at: string;
  editor: string | null;
}
/** A text the question has had (admin_support_faq_history). `editor` is null in the first ones and when the account is gone. */
export interface SupportFaqVersion extends Omit<SupportFaqDraft, 'sort_order'> {
  revision: number;
  saved_at: string;
  editor: string | null;
}

export type AssistantConversationFilter = 'all' | 'not_helped' | 'fallback' | 'failed' | 'proposal';
export interface PanelAssistantConversation {
  conversation_id: string;
  driver_profile_id: string | null;
  driver_name: string | null;
  is_test: boolean;
  character: AssistantCharacter;
  locale: AssistantLocale;
  turns: number;
  not_helped: number;
  fallbacks: number;
  failures: number;
  proposals: number;
  last_question: string;
  last_turn_at: string;
  total_count: number;
}
export interface PanelAssistantTurn {
  turn_id: string;
  started_at: string;
  state: 'open' | 'answered' | 'failed' | 'abandoned';
  question: string;
  answer: AssistantAnswer | null;
  outcome: string | null;
  used_tools: string[];
  helped: boolean | null;
  proposal_outcome: AssistantProposalOutcome | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_micro_usd: number | null;
}
export interface PanelAssistantStats {
  questions: number;
  drivers: number;
  answered: number;
  fallbacks: number;
  failures: number;
  helped: number;
  notHelped: number;
  proposals: number;
  confirmed: number;
  mode: string;
  /** Whether a question would be answered: until then, no screen of the app offers it. */
  providerReady: boolean;
  model: string | null;
  dailyLimit: number;
  capMicroUsd: number;
  spentMicroUsd: number;
}
