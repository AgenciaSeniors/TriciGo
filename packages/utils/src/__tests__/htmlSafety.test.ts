import { describe, it, expect } from 'vitest';
import { escapeHtml, serializeJsonLd, safeInternalPath } from '../htmlSafety';

describe('escapeHtml', () => {
  it('escapes the five HTML metacharacters', () => {
    expect(escapeHtml(`<img src=x onerror="a('b')"> & co`)).toBe(
      '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt; &amp; co',
    );
  });

  it('turns null and undefined into an empty string and keeps numbers', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(1500)).toBe('1500');
  });
});

describe('serializeJsonLd', () => {
  const hostile = {
    '@type': 'Article',
    headline: 'Título</script><script>alert(1)</script>',
    description: 'A <!-- comment --> & \u2028 line',
  };

  it('never closes the script element it is written into', () => {
    const out = serializeJsonLd(hostile);
    expect(out).not.toMatch(/<\/script/i);
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(out).not.toContain('\u2028');
  });

  it('is still the same JSON', () => {
    expect(JSON.parse(serializeJsonLd(hostile))).toEqual(hostile);
  });
});

describe('safeInternalPath', () => {
  it.each([
    ['/', '/'],
    ['/rides/abc?tab=1#top', '/rides/abc?tab=1#top'],
    ['/empresas/registro', '/empresas/registro'],
    ['/a:b', '/a:b'],
  ])('keeps the same-site path %s', (raw, expected) => {
    expect(safeInternalPath(raw)).toBe(expected);
  });

  it.each([
    ['//evil.example'],
    ['/\\evil.example'],
    ['/\\/evil.example'],
    ['\\\\evil.example'],
    ['/\t/evil.example'],
    ['/\n/evil.example'],
    ['/a/..//evil.example'],
    ['/.//evil.example'],
    ['/%2e//evil.example'],
    ['/a/..//evil.example/x?to=/rides#top'],
    ['/.//evil.example?a=1#b'],
    ['/%2e//evil.example#b'],
    ['https://evil.example'],
    ['javascript:alert(1)'],
    [' /rides'],
    [''],
    [null],
    [undefined],
  ])('refuses %j', (raw) => {
    expect(safeInternalPath(raw)).toBeNull();
  });

  it('whatever it returns stays on the site when it is read again', () => {
    const origin = 'https://tricigo.com';
    const parts = ['', '.', '..', 'a', '%2e', '%2E%2e', '%2f', '%5c', 'evil.example', 'evil.example:80', 'u@evil.example', 'https:', ';', ' '];
    const tails = ['', '?to=//evil.example', '#//evil.example', '?a=/../..//x#/..//y'];
    let paths = parts.map((part) => `/${part}`);
    const all = [...paths];
    for (let depth = 2; depth <= 4; depth++) {
      paths = paths.flatMap((path) => parts.map((part) => `${path}/${part}`));
      all.push(...paths);
    }
    const left: string[] = [];
    let kept = 0;
    for (const [n, path] of all.entries()) {
      const raw = path + tails[n % tails.length];
      const out = safeInternalPath(raw);
      if (out === null) continue;
      kept++;
      const once = new URL(out, origin);
      const twice = new URL(once.pathname + once.search + once.hash, origin);
      if (!/^\/(?!\/)/.test(out) || once.origin !== origin || twice.origin !== origin || safeInternalPath(out) !== out) left.push(raw);
    }
    expect(all.length).toBeGreaterThan(40_000);
    expect(kept).toBeGreaterThan(10_000);
    expect(left).toEqual([]);
    // Over 40 000 paths: 1.6 to 3.7 s in CI, where it shares 4 cores with the other suites.
  }, 30_000);
});
