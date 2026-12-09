// ============================================================
// Google Search Console ownership tag (TG-16).
//
// The site carries <meta name="google-site-verification"> only when the build
// gets NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION. Without it, no tag and no empty one.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import { siteVerification } from '../lib/siteMetadata';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('Search Console verification', () => {
  it('a code becomes the google verification, trimmed', () => {
    expect(siteVerification('abc123_XYZ')).toEqual({ verification: { google: 'abc123_XYZ' } });
    expect(siteVerification('  abc123  \n')).toEqual({ verification: { google: 'abc123' } });
  });

  it('no code, no tag', () => {
    expect(siteVerification(undefined)).toEqual({});
    expect(siteVerification('')).toEqual({});
    expect(siteVerification('   ')).toEqual({});
  });

  it('the root metadata reads it from the build environment', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION', 'code-from-search-console');
    const withCode = await import('../lib/siteMetadata');
    expect(withCode.siteMetadata.verification).toEqual({ google: 'code-from-search-console' });

    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION', '');
    const without = await import('../lib/siteMetadata');
    expect(without.siteMetadata.verification).toBeUndefined();
  });
});
