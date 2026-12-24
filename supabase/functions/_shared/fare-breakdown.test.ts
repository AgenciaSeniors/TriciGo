import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const START = '// One breakdown for every place that shows a price (TG-36)';
const END = '// ── End of the shared breakdown ──';

function shared(file: string): string {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  expect(text.split(START)).toHaveLength(2);
  expect(text.split(END)).toHaveLength(2);
  return text.slice(text.indexOf(START), text.indexOf(END));
}

it('the e-mail adds up a price and names it with the text of packages/utils (TG-36)', () => {
  expect(shared('./fare-breakdown.ts')).toBe(shared('../../../packages/utils/src/farePresentation.ts'));
});
