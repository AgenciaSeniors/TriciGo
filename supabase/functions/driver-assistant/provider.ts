// The model: open weights hosted by Scaleway in Paris, with an OpenAI-compatible API. Everything
// that depends on the provider is in this file. The models are an allowlist: a name in
// platform_config that is not here is an error, never a request to somebody else.
export interface Model {
  /** EUR per million tokens (scaleway.com, 2026-12-23). */
  input: number;
  output: number;
  extra?: Record<string, unknown>;
}

export const MODELS: Readonly<Record<string, Model>> = {
  'mistral-small-3.2-24b-instruct-2506': { input: 0.15, output: 0.35 },
  'gemma-4-26b-a4b-it': { input: 0.25, output: 0.5 },
  'qwen3.6-35b-a3b': { input: 0.25, output: 1.5, extra: { reasoning_effort: 'none' } },
  'deepseek-v4.1-flash-1214': { input: 0.6, output: 1.8 },
};

export const API_URL = 'https://api.scaleway.ai/v1/chat/completions';
/** Their list of models: free, and it needs a key that works. */
export const MODELS_URL = 'https://api.scaleway.ai/v1/models';
export const MAX_CALLS = 4;
/** It answers with ids, not with prose. */
export const MAX_OUTPUT_TOKENS = 300;
/** Every request the engine sends stays under this (requestSize). */
export const MAX_INPUT_CHARS = 48_000;
/** Above the exchange rate on purpose: the monthly cap in dollars falls short, never over. */
const USD_PER_EUR = 1.25;

export function costMicroUsd(model: Model, inputTokens: number, outputTokens: number): number {
  return Math.ceil((inputTokens * model.input + outputTokens * model.output) * USD_PER_EUR);
}
/** What a request of this size could cost at most. A token is a byte or more, so there are never more
 *  tokens than bytes. A real one is some three characters: most of what is set aside comes back. */
export const worstCost = (model: Model, size: number): number => costMicroUsd(model, size, MAX_OUTPUT_TOKENS);
/** What a turn could cost at most, with the dearest model. */
export const RESERVE_MICRO_USD = Math.max(...Object.values(MODELS).map((model) => MAX_CALLS * worstCost(model, MAX_INPUT_CHARS)));

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface Completion {
  content: string;
  toolCalls: ToolCall[];
  inputTokens: number;
  outputTokens: number;
}
export interface CompletionRequest {
  messages: ChatMessage[];
  tools: readonly object[];
  /** The function it has to call: one by its name, or 'any' of the list. */
  force?: string;
  timeoutMs: number;
}
export type Complete = (request: CompletionRequest) => Promise<Completion>;

/** What Scaleway answers to everybody with this key: 423 while the account had no card. */
const REFUSALS: readonly number[] = [401, 402, 403, 423];

export class ProviderError extends Error {
  readonly code: 'timeout' | 'network' | 'http' | 'invalid';
  readonly status: number;
  constructor(code: ProviderError['code'], status = 0) {
    super(status ? `provider ${code} ${status}` : `provider ${code}`);
    this.code = code;
    this.status = status;
  }
  /** The key is wrong, or the account has no money, no card or is locked: no question will be answered until somebody looks at it. */
  get refusesKey(): boolean {
    return this.code === 'http' && REFUSALS.includes(this.status);
  }
  /** Worth one more try: nothing was generated and it may pass. */
  get retryable(): boolean {
    return this.code === 'network' || (this.code === 'http' && (this.status === 429 || this.status >= 500));
  }
}

/** Its bytes in UTF-8, or more: another alphabet and an emoji count for six, as they are written when they are escaped. */
export const weight = (text: string): number => {
  const count = (kind: RegExp): number => text.match(kind)?.length ?? 0;
  return text.length + count(/[\u0080-\u024F]/g) + 2 * count(/[\u2010-\u2027]/g) + 5 * count(/[^\u0000-\u024F\u2010-\u2027]/g);
};
/** What is sent. In one place: its size is what is set aside for it. */
const bodyOf = (modelId: string, messages: ChatMessage[], tools: readonly object[], force?: string): string => JSON.stringify({
  model: modelId,
  messages: messages.map(toWire),
  tools,
  tool_choice: force === 'any' ? 'required' : force ? { type: 'function', function: { name: force } } : 'auto',
  max_tokens: MAX_OUTPUT_TOKENS,
  temperature: 0.3,
  ...MODELS[modelId]?.extra,
});
/** What a request weighs, all of it. As if it forced the answer, which is the longest way to send it. */
export const requestSize = (messages: ChatMessage[], tools: readonly object[], modelId: string): number => weight(bodyOf(modelId, messages, tools, 'responder'));

const toWire = (message: ChatMessage): object => {
  if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content,
      tool_calls: message.toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })),
    };
  }
  return { role: message.role, content: message.content };
};

/** The errors of this function carry a status and a code, never what was said. */
export function scaleway(key: string, modelId: string, fetchImpl: typeof fetch = fetch): Complete {
  if (!MODELS[modelId]) throw new ProviderError('invalid');
  return async ({ messages, tools, force, timeoutMs }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    const body = bodyOf(modelId, messages, tools, force);
    try {
      let response: Response;
      try {
        response = await fetchImpl(API_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body,
          signal: controller.signal,
        });
      } catch {
        throw new ProviderError(controller.signal.aborted ? 'timeout' : 'network');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new ProviderError('http', response.status);
      }
      // The timer covers the body too: a server that sends headers and then nothing is a timeout.
      const data = await response.json().catch(() => {
        throw new ProviderError(controller.signal.aborted ? 'timeout' : 'invalid');
      });
      const message = data?.choices?.[0]?.message;
      if (!message || typeof message !== 'object') throw new ProviderError('invalid');
      const content = typeof message.content === 'string' ? message.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim() : '';
      const toolCalls: ToolCall[] = (Array.isArray(message.tool_calls) ? message.tool_calls : [])
        .filter((call: { function?: { name?: unknown } }) => typeof call?.function?.name === 'string')
        .map((call: { id?: unknown; function: { name: string; arguments?: unknown } }, index: number) => ({
          // Nine letters and digits: Mistral refuses any other id that comes back.
          id: typeof call.id === 'string' && call.id ? call.id : `call${String(index).padStart(5, '0')}`,
          name: call.function.name,
          arguments: typeof call.function.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function.arguments ?? {}),
        }));
      // Without a count, or with a zero, the worst case: the spend is never understated.
      const count = (value: unknown, fallback: number) => (typeof value === 'number' && value > 0 ? Math.ceil(value) : fallback);
      return {
        content,
        toolCalls,
        inputTokens: count(data?.usage?.prompt_tokens, weight(body)),
        outputTokens: count(data?.usage?.completion_tokens, MAX_OUTPUT_TOKENS),
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

export type Readiness = 'ready' | 'no_key' | 'bad_key' | 'no_model' | 'refused';
/**
 * Whether a question would be answered, without asking one: the key is there, it works and the model is
 * in their list. null when their server did not say: nothing changes until it does.
 */
export async function readiness(key: string, modelId: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<Readiness | null> {
  if (!key) return 'no_key';
  if (!MODELS[modelId]) return 'no_model';
  try {
    const response = await fetchImpl(MODELS_URL, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 401 || response.status === 403) return 'bad_key';
    if (!response.ok) return null;
    const list: unknown = (await response.json())?.data;
    if (!Array.isArray(list)) return null;
    return list.some((model: { id?: unknown }) => model?.id === modelId) ? 'ready' : 'no_model';
  } catch {
    return null;
  }
}

/** Room for the word, and for a model that says a little more. */
const ONE_WORD_TOKENS = 20;
const oneWordBody = (modelId: string): string => JSON.stringify({
  model: modelId, messages: [{ role: 'user', content: 'Responde solo: ok' }], max_tokens: ONE_WORD_TOKENS, ...MODELS[modelId]?.extra,
});
/** What asking for it could cost at most, with any of the models. It is set aside before it is asked. */
export const ONE_WORD_MICRO_USD = Math.max(...Object.entries(MODELS).map(([id, model]) => costMicroUsd(model, weight(oneWordBody(id)), ONE_WORD_TOKENS)));
/**
 * The list also answers for an account that cannot ask anything (2026-12-24: without a card, 423 to every
 * question). Only an answer opens the doors: one word. null when their server did not say, or answered with
 * nothing.
 */
export async function oneWord(key: string, modelId: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<'ready' | 'refused' | null> {
  try {
    const word = await fetchImpl(API_URL, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs), body: oneWordBody(modelId),
    });
    if (REFUSALS.includes(word.status)) return 'refused';
    if (!word.ok) return null;
    // Being polite is not answering: what was asked for has to be there, a word. What it thought is not one.
    const said: unknown = (await word.json())?.choices?.[0]?.message?.content;
    return typeof said === 'string' && /[\p{L}\p{N}]/u.test(said.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '')) ? 'ready' : null;
  } catch {
    return null;
  }
}
