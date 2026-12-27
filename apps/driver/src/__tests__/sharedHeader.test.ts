/**
 * One header for the whole app (TG-104): a screen that needs a back button uses
 * the shared `ScreenHeader` of @tricigo/ui (or `ProfileScreenHeader`, which is
 * the same header), never a back arrow or a «← Volver» link of its own.
 *
 * ALLOWED lists the files left for later and the arrows that are not a back
 * button, each with its reason. An entry that no longer finds anything fails,
 * so the list only shrinks.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const APP = path.resolve(__dirname, '../..');
const OWN_BACK = /name=["'](arrow-back|chevron-back)["']|name: ['"](arrow-back|chevron-back)['"]|←/;

const ALLOWED: Record<string, string> = {
  // The chat header carries the rider's avatar, presence and safety menu: left for later.
  'app/chat/[rideId].tsx': 'chat, left for later',
  // The trip screen is changed by open PR #1474: left for later.
  'app/trip/[id].tsx': 'trip, open PR #1474',
  // La Piquera opens on a picture that goes up to the edge: the same button, in the same place, over it.
  'src/components/assistant/parts.tsx': 'the assistant, over its pictures',
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

const files = [...walk(path.join(APP, 'app')), ...walk(path.join(APP, 'src'))]
  .map((f) => path.relative(APP, f).split(path.sep).join('/'));
const withOwnBack = files.filter((f) => OWN_BACK.test(fs.readFileSync(path.join(APP, f), 'utf8')));

describe('one shared header (TG-104)', () => {
  it('no screen draws its own back button', () => {
    expect(withOwnBack.filter((f) => !(f in ALLOWED))).toEqual([]);
  });

  it('every allowlist entry still finds something', () => {
    expect(Object.keys(ALLOWED).filter((f) => !withOwnBack.includes(f))).toEqual([]);
  });
});
