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
export const MAX_CALLS = 4;
export const MAX_OUTPUT_TOKENS = 500;
/** The engine keeps every request under this; three characters per token is the worst case in Spanish. */
export const MAX_INPUT_CHARS = 48_000;
/** Above the exchange rate on purpose: the monthly cap in dollars falls short, never over. */
const USD_PER_EUR = 1.25;

export function costMicroUsd(model: Model, inputTokens: number, outputTokens: number): number {
  return Math.ceil((inputTokens * model.input + outputTokens * model.output) * USD_PER_EUR);
}
/** What a turn could cost at most, with the dearest model. */
export const RESERVE_MICRO_USD = Math.max(
  ...Object.values(MODELS).map((model) => MAX_CALLS * costMicroUsd(model, MAX_INPUT_CHARS / 3, MAX_OUTPUT_TOKENS)),
);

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
  /** Name of the only function the model may call. */
  force?: string;
  timeoutMs: number;
}
export type Complete = (request: CompletionRequest) => Promise<Completion>;

export class ProviderError extends Error {
  readonly code: 'timeout' | 'network' | 'http' | 'invalid';
  readonly status: number;
  constructor(code: ProviderError['code'], status = 0) {
    super(status ? `provider ${code} ${status}` : `provider ${code}`);
    this.code = code;
    this.status = status;
  }
  /** Worth one more try: nothing was generated and it may pass. */
  get retryable(): boolean {
    return this.code === 'network' || (this.code === 'http' && (this.status === 429 || this.status >= 500));
  }
}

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
  const model = MODELS[modelId];
  if (!model) throw new ProviderError('invalid');
  return async ({ messages, tools, force, timeoutMs }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    const body = JSON.stringify({
      model: modelId,
      messages: messages.map(toWire),
      tools,
      tool_choice: force ? { type: 'function', function: { name: force } } : 'auto',
      max_tokens: MAX_OUTPUT_TOKENS,
      temperature: 0.3,
      ...model.extra,
    });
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
          id: typeof call.id === 'string' && call.id ? call.id : `call_${index}`,
          name: call.function.name,
          arguments: typeof call.function.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function.arguments ?? {}),
        }));
      // Without a count, the worst case: the spend is never understated.
      const count = (value: unknown, fallback: number) => (typeof value === 'number' && value >= 0 ? Math.ceil(value) : fallback);
      return {
        content,
        toolCalls,
        inputTokens: count(data?.usage?.prompt_tokens, Math.ceil(body.length / 3)),
        outputTokens: count(data?.usage?.completion_tokens, MAX_OUTPUT_TOKENS),
      };
    } finally {
      clearTimeout(timer);
    }
  };
}
