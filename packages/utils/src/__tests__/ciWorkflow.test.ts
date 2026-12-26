// The tests run in parallel parts in GitHub (.github/workflows/ci.yml), and master asks for one check,
// "Lint, Type Check & Test". Two mistakes there would go unseen, because everything stays green: a suite that
// no part runs, and the required check passing, or being skipped, with a part in red (GitHub counts a skipped
// required check as passed).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const CI = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r/g, '');

/** The text of each job: from its name, two spaces in, to the next one. */
const jobs = new Map(CI.slice(CI.indexOf('\njobs:\n')).split(/^ {2}(?=[\w-]+:$)/m).slice(1)
  .map((text) => [text.slice(0, text.indexOf(':')), text]));
/** The value of a key of a job, without the comments. */
const key = (job: string, name: string) => jobs.get(job)?.match(new RegExp(`^ {4}${name}: (.*)$`, 'm'))?.[1];
/** The script of the only step of the required check, and what it reads. */
const gate = jobs.get('lint-typecheck-test') ?? '';
const script = (gate.match(/^ {8}run: \|\n((?: {10}.*\n)+)/m)?.[1] ?? '').replace(/^ {10}/gm, '');

/** Every package with a `test` script. */
const suites = ['apps', 'packages', 'tools'].flatMap((folder) => {
  const at = join(ROOT, folder);
  if (!existsSync(at)) return [];
  return readdirSync(at).map((name) => join(at, name, 'package.json')).filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, 'utf8')) as { name: string; scripts?: Record<string, string> })
    .filter((pkg) => pkg.scripts?.test).map((pkg) => pkg.name);
});
/** The filters of each part of the tests, as turbo reads them: `!name` leaves a package out. */
const parts = Array.from((jobs.get('tests') ?? '').matchAll(/^ {12}filter: (.*)$/gm), ([, line]) =>
  line!.trim().split(/\s+/).map((flag) => flag.replace('--filter=', '')));
const runs = (filters: string[], pkg: string) => {
  const named = filters.filter((f) => !f.startsWith('!'));
  return !filters.includes(`!${pkg}`) && (named.length === 0 || named.includes(pkg));
};

describe('the parts of the tests', () => {
  it('run every suite, once', () => {
    expect(suites.length).toBeGreaterThanOrEqual(7);
    expect(suites.map((pkg) => [pkg, parts.filter((filters) => runs(filters, pkg)).length])).toEqual(suites.map((pkg) => [pkg, 1]));
  });

  it('run the tests of a package that nobody has written yet', () => {
    expect(parts.filter((filters) => runs(filters, '@tricigo/new-package'))).toHaveLength(1);
  });

  it('pass their filter to turbo, and one in red does not stop the others', () => {
    expect(jobs.get('tests')).toMatch(/^ {8}run: pnpm turbo run test \$FILTER$/m);
    expect(jobs.get('tests')).toMatch(/^ {10}FILTER: \$\{\{ matrix\.filter \}\}$/m);
    expect(jobs.get('tests')).toMatch(/^ {6}fail-fast: false$/m);
  });
});

describe('the required check', () => {
  it('has the name that the protection of master asks for, and waits for every other job', () => {
    expect(key('lint-typecheck-test', 'name')).toBe('Lint, Type Check & Test');
    const waits = key('lint-typecheck-test', 'needs')?.replace(/[[\]\s]/g, '').split(',').sort();
    expect(waits).toEqual(Array.from(jobs.keys()).filter((job) => job !== 'lint-typecheck-test').sort());
  });

  it('is never skipped', () => {
    expect(key('lint-typecheck-test', 'if')).toBe('always()');
  });

  it('reads the result of each part', () => {
    const read = Array.from(gate.matchAll(/^ {10}\w+: \$\{\{ needs\.([\w-]+)\.result \}\}$/gm), ([, job]) => job).sort();
    expect(read).toEqual(Array.from(jobs.keys()).filter((job) => job !== 'lint-typecheck-test').sort());
  });

  it.each([
    ['success', 'success', true],
    ['failure', 'success', false], ['success', 'failure', false],
    ['cancelled', 'success', false], ['success', 'cancelled', false],
    ['skipped', 'success', false], ['success', 'skipped', false],
    ['', 'success', false], ['success', '', false],
  ])('with checks "%s" and tests "%s", passes: %s', (CHECKS, TESTS, passes) => {
    expect(script).toContain('TESTS');
    // As GitHub runs it: bash that stops at the first command that fails.
    const { status } = spawnSync('bash', ['-e', '-c', script], { env: { PATH: process.env.PATH, CHECKS, TESTS } as unknown as NodeJS.ProcessEnv });
    expect(status === 0).toBe(passes);
  });
});
