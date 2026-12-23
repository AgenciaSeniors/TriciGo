// What is chosen looks the same on every page of a ride: a soft fill, the orange outline and a mark.
// The full orange is only for the main action, and an amount is in the colour of the text (TG-18).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');

/** The declarations that say "this one", of the rule with exactly this selector. */
function chosen(file: string, selector: string): Record<string, string> {
  const css = read(file);
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`${file} has no rule ${selector}`);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  const all = Object.fromEntries(body.split(';').map((d) => d.split(':').map((part) => part.trim())).filter((d) => d.length === 2));
  return { fill: all.background!, outline: all['border-color']!, line: all['box-shadow']! };
}

const RULES: Array<[string, string, string]> = [
  ['how it is paid', 'app/book/book.css', ".book-choice[aria-pressed='true']"],
  ['the service', 'app/book/book.css', '.book-service[data-selected]'],
  ['who travels', 'components/guest-ride.css', ".guest-ride-options button[aria-pressed='true']"],
  ['the filter of the history', 'app/globals.css', '.rides-filter-tab--active'],
  ['the reason of a dispute and of a cancellation', 'app/track/[id]/track.css', '.track-dialog-reasons label:has(:checked)'],
  ['the kind of a lost item', 'app/rides/rides.css', ".ride-help-category[aria-pressed='true']"],
  ['how a gift finds its person', 'app/wallet/gift/gift.css', ".gift-modes button[aria-pressed='true']"],
  ['what was good about the driver', 'components/rate-driver.css', ".rate-driver-tags button[aria-pressed='true']"],
];

describe('the chosen option', () => {
  it.each(RULES)('%s', (_, file, selector) => {
    expect(chosen(file, selector)).toEqual({
      fill: 'var(--primary-alpha-10)', outline: 'var(--primary)', line: 'inset 0 0 0 1px var(--primary)',
    });
  });

  // The radio of a reason is its own mark.
  it.each(['app/book/page.tsx', 'components/GuestRideForm.tsx', 'app/rides/page.tsx', 'app/rides/[id]/lost-item/page.tsx', 'app/wallet/gift/page.tsx', 'components/RateDriverCard.tsx'])(
    'has a mark besides its colour in %s', (file) => { expect(read(file)).toContain('<ChoiceMark />'); });
});

it('the total of a ride is in the colour of the text', () => {
  expect(read('app/rides/[id]/page.tsx')).not.toContain("color: 'var(--primary-text)'");
});
