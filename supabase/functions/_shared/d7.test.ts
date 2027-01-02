import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendSmsViaD7 } from './d7.ts';

// Runs the real sender. Replaced: Deno (its env) and fetch, which records what D7 would receive.
const env: Record<string, string> = { D7_API_TOKEN: 'd7-test', D7_SENDER_ID: 'TriciGo' };
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ request_id: 'req-1' }), { status: 200 }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The message D7 received. */
const sentMessage = () => JSON.parse(String(fetchMock.mock.calls[0][1].body)).messages[0];

describe('sendSmsViaD7 data coding', () => {
  it('is unicode with no options', async () => {
    await sendSmsViaD7('+5355512345', 'Tu código');
    expect(sentMessage().data_coding).toBe('unicode');
  });

  it('is unicode when the options do not ask for anything else', async () => {
    await sendSmsViaD7('+5355512345', 'Tu código', { eventType: 'otp' });
    expect(sentMessage().data_coding).toBe('unicode');
  });

  it('is text when the caller asks for it', async () => {
    await sendSmsViaD7('+5355512345', 'TriciGo: una flota te espera', { dataCoding: 'text' });
    expect(sentMessage().data_coding).toBe('text');
  });

  it('is unicode when the caller asks for that', async () => {
    await sendSmsViaD7('+5355512345', 'Tu código', { dataCoding: 'unicode' });
    expect(sentMessage().data_coding).toBe('unicode');
  });

  it('changes nothing else in the message', async () => {
    await sendSmsViaD7('+5355512345', 'TriciGo: una flota te espera', { dataCoding: 'text' });
    expect(sentMessage()).toEqual({
      channel: 'sms',
      recipients: ['+5355512345'],
      content: 'TriciGo: una flota te espera',
      msg_type: 'text',
      data_coding: 'text',
    });
  });
});

describe('sendSmsViaD7 time limit and tracking', () => {
  it('passes the signal to fetch and says timeout when it was aborted', async () => {
    const controller = new AbortController();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBe(controller.signal);
      controller.abort();
      throw new DOMException('The operation was aborted.', 'AbortError');
    });
    expect(await sendSmsViaD7('+5355512345', 'hola', { signal: controller.signal })).toEqual({
      ok: false,
      status: 0,
      error: 'timeout',
    });
  });

  it('sends no signal when it gets none (the request is unchanged)', async () => {
    await sendSmsViaD7('+5355512345', 'hola');
    expect(Object.keys(fetchMock.mock.calls[0][1])).not.toContain('signal');
  });

  it('logs an sms_deliveries insert that answers { error }, without the phone, and stays accepted', async () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      errors.push(a.map(String).join(' '));
    });
    const tracker = {
      from: () => ({ insert: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value' } }) }),
    };
    const res = await sendSmsViaD7('+5355512345', 'hola', { tracker: tracker as never });
    expect(res.ok).toBe(true);
    expect(errors.join('\n')).toContain('sms_deliveries insert failed');
    expect(errors.join('\n')).toContain('23505');
    expect(errors.join('\n')).not.toContain('5355512345');
  });
});

describe('sendSmsViaD7 codeRef (00887)', () => {
  const insert = vi.fn(async (_row: Record<string, unknown>) => ({ error: null }));
  const tracker = { from: () => ({ insert }) } as never;
  beforeEach(() => insert.mockClear());

  it('writes which code the SMS carries in its own column: the receipt of D7 replaces raw_dlr', async () => {
    const codeRef = { id: '7d4b64a3-d00e-4d06-98cc-08df63d3b0d2', expires_at: '2027-01-02T14:00:00.000Z' };
    await sendSmsViaD7('+5355512345', 'hola', { tracker, codeRef });
    expect(insert.mock.calls[0][0]).toMatchObject({ provider: 'd7', code_ref: codeRef });
  });

  it('does not name the column for any other SMS, so those do not need the migration', async () => {
    await sendSmsViaD7('+5355512345', 'hola', { tracker });
    expect(insert.mock.calls[0][0]).not.toHaveProperty('code_ref');
  });
});

describe('sendSmsViaD7 onAccepted', () => {
  it('is called with the request id before the sms_deliveries insert finishes', async () => {
    const order: string[] = [];
    let release!: () => void;
    const tracker = {
      from: () => ({
        insert: () => {
          order.push('insert started');
          return new Promise((resolve) => {
            release = () => resolve({ error: null });
          });
        },
      }),
    };
    const sent = sendSmsViaD7('+5355512345', 'hola', {
      tracker: tracker as never,
      onAccepted: (r) => order.push(`accepted ${r.requestId}`),
    });
    await vi.waitFor(() => expect(order).toEqual(['accepted req-1', 'insert started']));
    release();
    expect((await sent).ok).toBe(true);
  });

  it('is not called when D7 refuses', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ errors: ['blocked'] }), { status: 200 }));
    const onAccepted = vi.fn();
    await sendSmsViaD7('+5355512345', 'hola', { onAccepted });
    expect(onAccepted).not.toHaveBeenCalled();
  });
});
