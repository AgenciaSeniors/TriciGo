// What changes from one app to the other. The engine keeps the loop, the money, the limits of a request
// and the rule that nothing the model writes is shown; a pack says what can be read, said and offered.
import type { Reading } from './facts.ts';
import type { Guide } from './guides.ts';
import type { Openings, Phrase } from './phrases.ts';
import type { AccountTool, Action, Locale, PastTurn, PublishedQuestion, Voice } from './types.ts';

export interface PromptInput {
  character: Voice;
  locale: Locale;
  approved: boolean;
  faqs: readonly PublishedQuestion[];
  guides: readonly Guide[];
  history: readonly PastTurn[];
}

export interface Pack {
  openings: Openings;
  phrases: Record<string, Phrase>;
  guides: readonly Guide[];
  /** Its question sounds like danger: the two sentences of safety go first, whatever the model chooses. */
  danger: (question: string) => boolean;
  /** Its readings of the account: the tools with one of these names are answered by readAccount. */
  accountTools: readonly AccountTool[];
  tools: readonly object[];
  prompt: (input: PromptInput) => string;
  read: (tool: AccountTool, data: unknown, locale: Locale, approved: boolean) => Reading | null;
  /** The reading that lists their trips, whose letters "viaje" names. */
  trips: AccountTool;
  /** It has the form that reports a trip (problema_viaje), and its answer says in "reporte" what they want about that. */
  reports?: true;
  /** What goes under the answer. Only what the readings of this turn allow, and what the person `said` in this
   *  conversation. */
  action: (args: Record<string, unknown>, readings: ReadonlyMap<AccountTool, Reading | null>, approved: boolean, said: readonly string[]) => Action | null;
  /** The screen that a sentence, or a published question, sends to: its button is there although the model forgets it. */
  goes?: Readonly<Record<string, Action>>;
  /** From the data and not from the model: nobody jokes about a suspension. */
  feeling: (data: Partial<Record<AccountTool, Record<string, unknown>>>) => 'bad' | 'good' | null;
}
