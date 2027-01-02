// The phone's time zone in a test (TG-102 review, TG102-02). Setting process.env.TZ
// moves Date only on a process's main thread: in a worker thread Date keeps the zone it
// started with, so a test that "puts the phone in Los Angeles" there could run its Los
// Angeles case in Tokyo and pass without exercising it. setDeviceTimeZone sets the zone
// and checks that Date really reads it, or throws.
import { afterEach, describe, expect, it } from 'vitest';
import { Worker } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setDeviceTimeZone } from '../timeZone.mjs';

const original = process.env.TZ;
afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

const AT = new Date('2026-12-10T03:30:00Z');

describe('setDeviceTimeZone', () => {
  it('moves Date to Tokyo (12 h) and then Los Angeles (19 h) at 2026-12-10T03:30Z', () => {
    setDeviceTimeZone('Asia/Tokyo');
    expect(AT.getHours()).toBe(12);
    setDeviceTimeZone('America/Los_Angeles');
    expect(AT.getHours()).toBe(19);
  });

  it('throws where TZ does not reach Date (a worker thread)', async () => {
    const helper = pathToFileURL(fileURLToPath(new URL('../timeZone.mjs', import.meta.url))).href;
    const code = `
      const { parentPort } = require('node:worker_threads');
      import(${JSON.stringify(helper)}).then((m) => {
        const zone = new Date('2026-12-10T03:30:00Z').getHours() === 12 ? 'America/Los_Angeles' : 'Asia/Tokyo';
        try { m.setDeviceTimeZone(zone); parentPort.postMessage('no error'); }
        catch (e) { parentPort.postMessage(String(e.message)); }
      });`;
    const message = await new Promise<string>((resolve, reject) => {
      const worker = new Worker(code, { eval: true });
      worker.once('message', (m) => { resolve(String(m)); void worker.terminate(); });
      worker.once('error', reject);
    });
    expect(message).toMatch(/did not change/);
  });
});
