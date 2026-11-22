import { describe, it, expect } from 'vitest';
import { systemDropNotice, SYSTEM_DROP_NOTICE_MAX_AGE_MS } from '../systemDropNotice';

// When the phone stopped the app and the system took the driver offline, opening the app again
// showed "Fuera de línea" with no reason. The home screen now says what happened.

const now = Date.parse('2026-11-20T17:09:00Z');
const drop = '2026-11-20T16:55:00Z';

describe('systemDropNotice', () => {
  it('shows the notice for a drop by the system less than 3 hours ago', () => {
    expect(systemDropNotice({ is_online: false, auto_offline_at: drop }, false, now, null)).toEqual({ dropAt: drop });
  });

  it('says nothing when the driver went offline himself (no system mark)', () => {
    expect(systemDropNotice({ is_online: false, auto_offline_at: null }, false, now, null)).toBeNull();
  });

  it('says nothing while the app shows the driver online', () => {
    expect(systemDropNotice({ is_online: false, auto_offline_at: drop }, true, now, null)).toBeNull();
  });

  it('says nothing when the server already has him online again', () => {
    expect(systemDropNotice({ is_online: true, auto_offline_at: drop }, false, now, null)).toBeNull();
  });

  it('says nothing for an old drop: he probably ended his day', () => {
    const old = new Date(now - SYSTEM_DROP_NOTICE_MAX_AGE_MS - 60_000).toISOString();
    expect(systemDropNotice({ is_online: false, auto_offline_at: old }, false, now, null)).toBeNull();
  });

  it('stays hidden after the driver closed it, until the next drop', () => {
    expect(systemDropNotice({ is_online: false, auto_offline_at: drop }, false, now, drop)).toBeNull();
    const next = '2026-11-20T17:05:00Z';
    expect(systemDropNotice({ is_online: false, auto_offline_at: next }, false, now, drop)).toEqual({ dropAt: next });
  });

  it('tolerates a phone clock a few minutes behind the server', () => {
    const ahead = new Date(now + 2 * 60_000).toISOString();
    expect(systemDropNotice({ is_online: false, auto_offline_at: ahead }, false, now, null)).toEqual({ dropAt: ahead });
  });

  it('says nothing without a profile or with an unreadable date', () => {
    expect(systemDropNotice(null, false, now, null)).toBeNull();
    expect(systemDropNotice({ is_online: false, auto_offline_at: 'not a date' }, false, now, null)).toBeNull();
  });
});
