// What is chosen looks the same on every page of a ride: a soft fill, the orange outline and a mark.
// The full orange is only for the main action, and an amount is in the colour of the text (TG-18).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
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

/** The buttons of a file that can be the chosen one, and whether each one draws the mark while it is. */
function pressable(file: string): Array<{ when: string; marked: boolean }> {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const same = (node: ts.Node) => node.getText(source).replace(/^!!/, '');
  const found: Array<{ when: string; marked: boolean }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === 'button') {
      const pressed = node.openingElement.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText(source) === 'aria-pressed');
      const value = pressed?.initializer;
      if (value && ts.isJsxExpression(value) && value.expression) {
        const when = same(value.expression);
        const marks = (n: ts.Node): boolean => (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
          && same(n.left) === when && n.right.getText(source) === '<ChoiceMark />') || !!ts.forEachChild(n, (c) => marks(c) || undefined);
        // A switch is drawn on and off.
        found.push({ when, marked: node.children.some(marks) || node.getText(source).includes('className="book-switch"') });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const RULES: Array<[string, string, string]> = [
  ['how it is paid', 'app/book/book.css', ".book-choice[aria-pressed='true']"],
  ['the service', 'app/book/book.css', '.book-service[data-selected]'],
  ['the vehicle of a delivery', 'components/booking-fields.css', ".delivery-vehicle[aria-pressed='true']"],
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

  // The hover of a phone stays after the tap. It weighs more than the rule of the chosen one.
  it.each([...new Set(RULES.map(([, file]) => file))])('keeps its colour under the finger in %s', (file) => {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    const hovers = [...css.matchAll(/([^{}]+):hover[^{}]*\{([^}]*)\}/g)].filter(([, , body]) => /background/.test(body!)).map(([, selector]) => selector!.trim());
    const plain = RULES.filter(([, f]) => f === file).map(([, , selector]) => selector.match(/\.[\w-]+/)![0]);
    for (const selector of hovers.filter((h) => plain.some((p) => new RegExp(`\\${p}(?![\\w-])`).test(h)))) {
      expect(selector).toMatch(/:not\(.*(aria-pressed='true'|--active|data-selected|:checked).*\)/);
    }
  });

  // Each button on its own: one mark in the file said nothing about the others (review of #2065). The radio of
  // a reason is its own mark.
  const OTHER_MARKS: Record<string, string> = {
    "motoCard.waitlist !== 'join'": 'its text changes from «Avísame» to «Te avisaremos»',
    'rating === star': 'the stars up to this one are filled',
  };
  it.each([
    ['app/book/page.tsx', 10], ['components/DeliveryVehiclePicker.tsx', 1], ['components/GuestRideForm.tsx', 2], ['app/rides/page.tsx', 1],
    ['app/rides/[id]/lost-item/page.tsx', 1], ['app/wallet/gift/page.tsx', 1], ['components/RateDriverCard.tsx', 2],
  ] as const)('every button that can be chosen in %s draws a mark while it is', (file, buttons) => {
    const all = pressable(file);
    expect(all).toHaveLength(buttons);
    expect(all.filter(({ when, marked }) => !marked && !OTHER_MARKS[when]).map(({ when }) => when)).toEqual([]);
  });
});

it('the total of a ride is in the colour of the text', () => {
  expect(read('app/rides/[id]/page.tsx')).not.toContain("color: 'var(--primary-text)'");
});
