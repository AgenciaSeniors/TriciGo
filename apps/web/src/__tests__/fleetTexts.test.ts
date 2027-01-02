// ============================================================
// /profile/fleet says what the app says (TG-18). The app's texts are in the
// `driver` namespace, which the web does not load (TG-62), so the web has its
// own copy in `web`. A text corrected in one place and not in the other would
// leave two answers to the same question.
// ============================================================

import { describe, expect, it } from 'vitest';
import { resources } from '@tricigo/i18n/config';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, path = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[path + key, value] as [string, string]] : leaves(value, `${path}${key}.`));
}

describe('the texts of a fleet', () => {
  it.each(['es', 'en', 'pt'] as const)('are those of the app in %s', (language) => {
    const { web, driver } = resources[language] as unknown as Record<'web' | 'driver', { fleet: Tree }>;
    const copied = leaves(web.fleet);
    expect(copied.length).toBeGreaterThan(100);
    expect(Object.fromEntries(leaves(driver.fleet))).toMatchObject(Object.fromEntries(copied));
  });
});
