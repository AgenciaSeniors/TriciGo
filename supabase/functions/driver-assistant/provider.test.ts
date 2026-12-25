import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_URL, costMicroUsd, MAX_INPUT_CHARS, MAX_OUTPUT_TOKENS, MODELS, MODELS_URL, ONE_WORD_MICRO_USD, oneWord, ProviderError, readiness, requestSize, RESERVE_MICRO_USD, scaleway, weight } from './provider.ts';

const KEY = 'test-key-that-must-not-leak';
const TOOLS = [{ type: 'function', function: { name: 'responder' } }];
const ask = (fetchImpl: typeof fetch, changes: object = {}, model = 'mistral-small-3.2-24b-instruct-2506') =>
  scaleway(KEY, model, fetchImpl)({ messages: [{ role: 'user', content: 'Hola' }], tools: TOOLS, timeoutMs: 5_000, ...changes });
const ok = (message: object, usage: unknown = { prompt_tokens: 100, completion_tokens: 20 }) =>
  vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message }], usage })));

afterEach(() => vi.useRealTimers());

describe('the request', () => {
  it('goes to Scaleway with the key in the header, and the conversation as the API wants it', async () => {
    const fetchImpl = ok({ content: 'Hola', tool_calls: [] });
    await ask(fetchImpl as unknown as typeof fetch, {
      force: 'responder',
      messages: [
        { role: 'system', content: 'S' }, { role: 'user', content: 'Hola' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'mi_saldo', arguments: '{}' }] }, { role: 'tool', toolCallId: 'c1', content: '{"datos":[]}' },
      ],
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(API_URL);
    expect(new URL(API_URL).hostname).toBe('api.scaleway.ai');
    expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ model: 'mistral-small-3.2-24b-instruct-2506', max_tokens: MAX_OUTPUT_TOKENS, tools: TOOLS, tool_choice: { type: 'function', function: { name: 'responder' } } });
    expect(body.messages.slice(2)).toEqual([
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'mi_saldo', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '{"datos":[]}' },
    ]);
    // Parameters that this API does not take.
    for (const name of ['n', 'user', 'frequency_penalty', 'logit_bias', 'top_logprobs']) expect(body).not.toHaveProperty(name);
  });
  it('any function of the list is "required" for them: with "auto" the model writes the name by hand, and gets it wrong', async () => {
    const fetchImpl = ok({ content: 'Hola' });
    await ask(fetchImpl as unknown as typeof fetch, { force: 'any' });
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]!.body)).tool_choice).toBe('required');
  });
  it('lets the model choose when nothing is forced, and turns off the reasoning of Qwen', async () => {
    const fetchImpl = ok({ content: 'Hola' });
    await ask(fetchImpl as unknown as typeof fetch, {}, 'qwen3.6-35b-a3b');
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]!.body))).toMatchObject({ tool_choice: 'auto', reasoning_effort: 'none' });
  });
  it('is never made for a model that is not in the list', () => {
    expect(() => scaleway(KEY, 'claude-or-anything')).toThrow(ProviderError);
  });
});

describe('the answer', () => {
  it('reads the calls, and gives an id to one that comes without it', async () => {
    const fetchImpl = ok({ content: null, tool_calls: [{ function: { name: 'mi_saldo', arguments: { a: 1 } } }, { id: 'x', function: { name: 'responder', arguments: '{"texto":"Hola"}' } }, { function: {} }] });
    expect(await ask(fetchImpl as unknown as typeof fetch)).toEqual({
      content: '', inputTokens: 100, outputTokens: 20,
      // Nine letters and digits: Mistral refuses any other id that comes back.
      toolCalls: [{ id: 'call00000', name: 'mi_saldo', arguments: '{"a":1}' }, { id: 'x', name: 'responder', arguments: '{"texto":"Hola"}' }],
    });
  });
  it('leaves out what the model thinks aloud', async () => {
    expect((await ask(ok({ content: '<think>El conductor…</think>\nHola' }) as unknown as typeof fetch)).content).toBe('Hola');
    expect((await ask(ok({ content: '<think>sin cerrar' }) as unknown as typeof fetch)).content).toBe('');
  });
  it('counts the worst case when the answer does not say what it used', async () => {
    const { inputTokens, outputTokens } = await ask(ok({ content: 'Hola' }, null) as unknown as typeof fetch);
    expect(inputTokens).toBeGreaterThan(50);
    expect(outputTokens).toBe(MAX_OUTPUT_TOKENS);
  });
});

describe('when it fails', () => {
  const failure = (fetchImpl: unknown, changes: object = {}) => ask(fetchImpl as typeof fetch, changes).then(() => null, (error: ProviderError) => error);
  it.each([[429, true], [500, true], [503, true], [400, false], [401, false], [402, false]])('HTTP %i, worth another try: %s', async (status, retryable) => {
    const error = (await failure(async () => new Response(`{"error":"${KEY} Hola"}`, { status })))!;
    expect(error).toMatchObject({ code: 'http', status, retryable, refusesKey: [401, 402].includes(status), message: `provider http ${status}` });
    expect(JSON.stringify(error)).not.toContain(KEY);
  });
  it('a network that is down can pass; an answer that is not one cannot', async () => {
    expect(await failure(async () => { throw new TypeError(`fetch failed ${KEY}`); })).toMatchObject({ code: 'network', retryable: true, message: 'provider network' });
    expect(await failure(async () => new Response('<html>'))).toMatchObject({ code: 'invalid', retryable: false });
    expect(await failure(async () => new Response('{"choices":[]}'))).toMatchObject({ code: 'invalid' });
  });
  it('gives up in time, also when the headers arrive and the body does not', async () => {
    vi.useFakeTimers();
    const silent = (_url: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
    const half = async (_url: unknown, init?: RequestInit) => new Response(new ReadableStream({ start: (controller) => init!.signal!.addEventListener('abort', () => controller.error(new Error('aborted'))) }));
    for (const fetchImpl of [silent, half]) {
      const pending = failure(fetchImpl, { timeoutMs: 3_000 });
      await vi.advanceTimersByTimeAsync(3_001);
      expect(await pending).toMatchObject({ code: 'timeout', retryable: false });
    }
  });
});

describe('the cost', () => {
  it('is in micro-dollars, never understated', () => {
    expect(costMicroUsd(MODELS['mistral-small-3.2-24b-instruct-2506'], 1_000_000, 0)).toBe(187_500);
    expect(costMicroUsd(MODELS['mistral-small-3.2-24b-instruct-2506'], 1, 1)).toBe(1);
  });
  it('reserves what the dearest model could spend in a turn, inside what 00801 accepts', () => {
    // One token is one byte or more: no request of this size can have more tokens than bytes.
    expect(RESERVE_MICRO_USD).toBe(4 * costMicroUsd(MODELS['deepseek-v4.1-flash-1214'], MAX_INPUT_CHARS, MAX_OUTPUT_TOKENS));
    expect(RESERVE_MICRO_USD).toBe(146_700);
    expect(RESERVE_MICRO_USD).toBeLessThanOrEqual(1_000_000);
  });
  it('weighs a request as it is sent, and more what takes more tokens than letters', async () => {
    const fetchImpl = ok({ content: 'Hola' });
    await ask(fetchImpl as unknown as typeof fetch);
    const sent = String(fetchImpl.mock.calls[0][1]!.body);
    const size = requestSize([{ role: 'user', content: 'Hola' }], TOOLS, 'mistral-small-3.2-24b-instruct-2506');
    expect(size).toBeGreaterThan(sent.length);
    expect(size).toBeLessThan(sent.length + 60);        // forcing the answer takes some more letters
    expect([weight('hola'), weight('¿Qué pasó…?'), weight('🛺'), weight('你好')]).toEqual([4, 16, 12, 12]);
    // Never less than its bytes, in any alphabet: that is what makes the reserve enough.
    for (const text of ['¿Cuánto me queda?', 'Então não é possível', '“Deliveries” — «a» … •', '€ № ﬁ', 'Привет', 'שלום', '🇨🇺👩🏽‍🚀', '\u0000\u07ff\uffff', '\ud800']) {
      expect(weight(text)).toBeGreaterThanOrEqual(new TextEncoder().encode(text).length);
    }
  });
});

describe('an account that the provider turns away', () => {
  it('is a wrong key, one that ran out, or an account without a card', () => {
    // 423 is what Scaleway answered for the four models before there was a card.
    expect([401, 402, 403, 423, 400, 404, 429, 500].filter((status) => new ProviderError('http', status).refusesKey)).toEqual([401, 402, 403, 423]);
  });
  it.each(Object.keys(MODELS))('what is set aside is the size of all that is sent (%s)', async (model) => {
    const messages = [{ role: 'user' as const, content: 'ñandú 🛺' }];
    for (const force of [undefined, 'any', 'responder'] as const) {
      const fetchImpl = ok({ content: 'Hola' });
      await ask(fetchImpl as unknown as typeof fetch, { messages, force }, model);
      expect(requestSize(messages, TOOLS, model)).toBeGreaterThanOrEqual(weight(String(fetchImpl.mock.calls[0]![1]!.body)));
    }
  });
  it('a count of zero is not a count: the worst case', async () => {
    const reply = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: 'Hola' } }], usage: { prompt_tokens: 0, completion_tokens: 0 } })));
    const completion = await scaleway(KEY, 'mistral-small-3.2-24b-instruct-2506', reply as unknown as typeof fetch)({ messages: [{ role: 'user', content: 'ñandú 🛺' }], tools: TOOLS, timeoutMs: 1_000 });
    expect(completion.outputTokens).toBe(MAX_OUTPUT_TOKENS);
    const body = String(reply.mock.calls[0]![1]!.body);
    expect(completion.inputTokens).toBe(weight(body));
    // And what counts is its bytes, not its letters.
    expect(completion.inputTokens).toBeGreaterThanOrEqual(new TextEncoder().encode(body).length);
  });
  it('after a question was refused, only an answer says that it works: one word, and what it costs', async () => {
    const model = 'mistral-small-3.2-24b-instruct-2506';
    const said = (content: unknown) => JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] });
    const server = (status: number, body: string | null = said('ok')) => vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(body, { status }));
    const check = (fetchImpl: unknown, id = model) => oneWord(KEY, id, 1_000, fetchImpl as typeof fetch);
    const locked = server(423);
    expect(await check(locked)).toBe('refused');
    expect(locked.mock.calls[0]![0]).toBe(API_URL);
    for (const [id, prices] of Object.entries(MODELS)) {
      // It asks for a word as the questions are asked (one that thinks would spend it all on thinking), and has room to say it.
      const asked = server(200);
      expect(await check(asked, id)).toBe('ready');
      const sent = String(asked.mock.calls[0]![1]!.body);
      const { max_tokens: room, messages, ...rest } = JSON.parse(sent);
      expect(rest).toEqual({ model: id, ...prices.extra });
      expect(messages).toEqual([{ role: 'user', content: expect.stringMatching(/ok/) }]);
      expect(room).toBeGreaterThanOrEqual(10);
      expect(ONE_WORD_MICRO_USD).toBeGreaterThanOrEqual(costMicroUsd(prices, weight(sent), room));
    }
    expect(ONE_WORD_MICRO_USD).toBeLessThan(1_000);
    expect([await check(server(200)), await check(server(500)), await check(server(429)), await check(async () => { throw new TypeError('down'); })]).toEqual(['ready', null, null, null]);
    // An answer with nothing in it is not one, whatever shape it has.
    for (const [status, body] of [[204, null], [200, ''], [200, '{}'], [200, '{"choices":[]}'], [200, '{"choices":[{}]}'], [200, '{"choices":[{"message":null}]}'], [200, 'null'], [200, '<html>'],
      [200, '{"choices":[{"message":{}}]}'], [200, '{"choices":[{"message":[]}]}'], [200, '{"choices":[{"message":"ok"}]}'],
      ...[undefined, null, '', ' \n', 7, {}, ['ok'], '<think>', '<think>veamos', '<think>ok</think> '].map((content) => [200, said(content)] as const)] as const) {
      expect(await check(server(status, body)), `${status} ${body}`).toBeNull();
    }
    expect([await check(server(200, said('<think>a ver</think>\nOk.'))), await check(server(200, said('Sí')))]).toEqual(['ready', 'ready']);
  });
});

describe('whether a question would be answered, without asking one', () => {
  const MODEL = 'mistral-small-3.2-24b-instruct-2506';
  const listed = (body: unknown, status = 200) => vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  const check = (fetchImpl: unknown, key = KEY, model = MODEL) => readiness(key, model, 1_000, fetchImpl as typeof fetch);

  it('asks for their list of models, which costs nothing', async () => {
    const fetchImpl = listed({ object: 'list', data: [{ id: 'other' }, { id: MODEL }] });
    expect(await check(fetchImpl)).toBe('ready');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(MODELS_URL);
    expect(MODELS_URL).toBe('https://api.scaleway.ai/v1/models');
    expect(init).toMatchObject({ headers: { Authorization: `Bearer ${KEY}` } });
    expect(init!.method).toBeUndefined();
  });
  it('says what is wrong, and does not ask without a key or for a model of nobody', async () => {
    const never = vi.fn();
    expect([await check(never, ''), await check(never, KEY, 'gpt-9')]).toEqual(['no_key', 'no_model']);
    expect(never).not.toHaveBeenCalled();
    expect([await check(listed({}, 401)), await check(listed({}, 403)), await check(listed({ data: [{ id: 'other' }] }))]).toEqual(['bad_key', 'bad_key', 'no_model']);
  });
  it('does not know when their server does not say', async () => {
    const down = async () => { throw new TypeError(`fetch failed ${KEY}`); };
    expect(await Promise.all([check(listed({}, 500)), check(listed({ data: 'x' })), check(async () => new Response('<html>')), check(down)])).toEqual([null, null, null, null]);
  });
});
