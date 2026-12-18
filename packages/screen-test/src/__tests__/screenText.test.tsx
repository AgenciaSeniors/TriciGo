import { createElement } from 'react';
import { expect, it } from 'vitest';
import { asScreenText, renderScreen, screenText } from '../dom';

// Intl separates "1:27 a. m." with a no-break space on some machines (Node 24 on Windows) and
// screenText() gives plain spaces: a test that looked for Intl's own text failed only there.
it.each([['no-break space', ' '], ['narrow no-break space', ' '], ['plain space', ' ']])(
  'a time written with a %s is found on screen with asScreenText()',
  async (_name, space) => {
    const time = `1:27${space}a.${space}m.`;
    await renderScreen(() => createElement('span', null, `Llegas ~${time}`));
    expect(screenText()).toContain(asScreenText(time));
    expect(asScreenText(time)).toBe('1:27 a. m.');
  },
);
