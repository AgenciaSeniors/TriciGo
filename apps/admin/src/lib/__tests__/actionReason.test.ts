// The panel and the server count a reason the same way. Postgres counts characters: an emoji is one,
// and JavaScript's `length` counts it as two, so the button came on for a reason the server refuses.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isReasonValid } from '../actionReason';

const SRC = join(__dirname, '../..');

describe('a reason', () => {
  it.each([['no', false], ['  no  ', false], ['😀a', false], ['😀😀', false], ['', false], ['ños', true], ['  sí, ', true], ['😀😀😀', true]])(
    '«%s» is long enough: %s', (reason, valid) => expect(isReasonValid(reason)).toBe(valid),
  );

  it('a change of role asks for 5 (set_team_member_role)', () => {
    expect(isReasonValid('😀😀a', 5)).toBe(false);
    expect(isReasonValid('ayuda', 5)).toBe(true);
  });

  it('is counted in one place: no page counts it on its own', () => {
    const own = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/__tests__|^browser/.test(file) && !file.endsWith('actionReason.ts'))
      .filter((file) => /\.trim\(\)\.length\s*(<|>=)\s*[2-9]/.test(readFileSync(join(SRC, file), 'utf8')));
    expect(own).toEqual([]);
  });
});
