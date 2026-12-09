// ============================================================
// The public values the production web build gets (TG-16).
//
// deploy-web.yml passes the PostHog key and host and the Search Console code
// to `next build` from repository variables. They are public (they end up in
// the HTML and the JS), so they are variables and never secrets; an empty one
// leaves its feature off. turbo passes NEXT_PUBLIC_* to the Next build on its
// own (inferred), so turbo.json does not list them.
// ============================================================

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const WORKFLOW = [
  resolve(__dirname, '../../../../.github/workflows/deploy-web.yml'),
  resolve(process.cwd(), '../../.github/workflows/deploy-web.yml'),
  resolve(process.cwd(), '.github/workflows/deploy-web.yml'),
].find((p) => existsSync(p))!;

/** The env block of the "Build web" step. */
function buildEnv(): string {
  const yml = readFileSync(WORKFLOW, 'utf8');
  const step = yml.slice(yml.indexOf('- name: Build web'));
  return step.slice(step.indexOf('env:'), step.indexOf('- name:', 1));
}

describe('deploy-web build env', () => {
  it.each(['NEXT_PUBLIC_POSTHOG_API_KEY', 'NEXT_PUBLIC_POSTHOG_HOST', 'NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION'])(
    '%s comes from a repository variable, not a secret',
    (name) => {
      expect(buildEnv()).toContain(`${name}: \${{ vars.${name} }}`);
      expect(buildEnv()).not.toContain(`secrets.${name}`);
    },
  );
});
