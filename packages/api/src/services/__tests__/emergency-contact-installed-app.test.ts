// The save of the "Contacto de emergencia" screen of the installed apps (1.8.1 and older), with the
// real customerService and trustedContactService over the real supabase-js and a stubbed fetch that
// answers like PostgREST. 00742 (TG-93) copies the contact into trusted_contacts on the profile
// write, and this pins the side of the app that the copy has to fit (R1-01 of the review of #1442):
// the app's next request counts the person's contacts before its insert and stops at 5, and its
// screen ignores only the duplicate error. So the copy can never be the fifth contact.
//
// What the database does on the profile write (copy or not) is the input of each case, taken from
// the rehearsal of 00742 (supabase/tests/00742/tests.sql, section B), which runs the trigger in
// Postgres.
//
// Differs from the installed copy in one thing: this addContact sends '' for an empty relationship,
// and the installed one sends null (00742 stores it empty; B5, B6 and B10 of the rehearsal).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

const USER = 'a0000000-0000-4000-8000-000000000001';
const PROFILE = 'b0000000-0000-4000-8000-000000000001';

interface Row {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  relationship: string;
  auto_share: boolean;
  is_emergency: boolean;
}

// The person's trusted_contacts, the requests the app made, and what the database does with the
// profile write.
let rows: Row[] = [];
let requests: string[] = [];
let onProfileWrite: () => void = () => {};
// A request that reaches the server and whose answer is lost.
let loseAnswerOf: string | null = null;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

function pgError(status: number, code: string, message: string) {
  return json(status, { code, message, details: null, hint: null });
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? 'GET';
  const call = `${method} ${url.pathname}`;
  requests.push(call);
  const answer = (res: Response) => {
    if (loseAnswerOf === call) {
      loseAnswerOf = null;
      throw new TypeError('Network request failed');
    }
    return res;
  };

  if (call === 'PATCH /rest/v1/customer_profiles') {
    onProfileWrite();
    return answer(json(200, { id: PROFILE, user_id: USER, ...JSON.parse(String(init?.body)) }));
  }
  if (call === 'HEAD /rest/v1/trusted_contacts') {
    expect(url.searchParams.get('user_id')).toBe(`eq.${USER}`);
    const n = rows.length;
    return answer(new Response(null, { status: 200, headers: { 'Content-Range': n ? `0-${n - 1}/${n}` : '*/0' } }));
  }
  if (call === 'POST /rest/v1/trusted_contacts') {
    const body = JSON.parse(String(init?.body)) as Omit<Row, 'id'> & { relationship: string | null };
    // The rules of the table: one row per person and phone, the limit of 5 (enforce_max_trusted_contacts),
    // and a relationship that is never null (00742).
    if (rows.some((r) => r.user_id === body.user_id && r.phone === body.phone)) {
      return answer(pgError(409, '23505', 'duplicate key value violates unique constraint "trusted_contacts_user_id_phone_key"'));
    }
    if (rows.length >= 5) {
      return answer(pgError(400, '23514', 'Maximum trusted contacts reached (5)'));
    }
    const row: Row = { ...body, relationship: body.relationship ?? '', id: `tc-${rows.length + 1}` };
    rows.push(row);
    return answer(json(201, row));
  }
  return json(404, { message: `unexpected ${call}` });
}

const client: SupabaseClient = createClient('https://proj.example.supabase.co', 'sb_publishable_TESTtestTESTtest', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: fakeFetch as typeof fetch },
});

vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { customerService } from '../customer.service';
import { trustedContactService } from '../trusted-contact.service';

// handleSave of apps/client/app/profile/emergency-contact.tsx (1.8.1) when the screen opened with
// no emergency contact in the list (with one, it updates that row and never counts). Returns what
// the person reads.
async function installedEmergencySave(contact: { name: string; phone: string; relationship: string }): Promise<'saved' | 'failed'> {
  try {
    await customerService.updateProfile(PROFILE, {
      emergency_contact: contact,
    } as Parameters<typeof customerService.updateProfile>[1]);
    await trustedContactService
      .addContact({ user_id: USER, ...contact, auto_share: true, is_emergency: true })
      .catch((err: { message?: string }) => {
        const msg = String(err?.message ?? err ?? '');
        if (msg.includes('duplicate') || msg.includes('unique') || msg.includes('23505')) return;
        throw err;
      });
    return 'saved';
  } catch {
    return 'failed';
  }
}

function seed(n: number): void {
  for (let i = 1; i <= n; i += 1) {
    rows.push({
      id: `k-${i}`, user_id: USER, name: `K${i}`, phone: `+535550000${i}`,
      relationship: '', auto_share: false, is_emergency: false,
    });
  }
}

const ANA = { name: 'Ana', phone: '+5355550300', relationship: 'Tía' };
// What 00742 does when it copies the contact.
const copyAna = () => {
  rows.push({ id: 'copy', user_id: USER, ...ANA, auto_share: false, is_emergency: true });
};

describe('the emergency contact screen of the installed apps', () => {
  beforeEach(() => {
    rows = [];
    requests = [];
    onProfileWrite = () => {};
    loseAnswerOf = null;
  });

  it('with 4 contacts the database leaves the contact to the app, which adds it and says saved (B1)', async () => {
    seed(4);
    expect(await installedEmergencySave(ANA)).toBe('saved');
    expect(rows.filter((r) => r.phone === ANA.phone)).toEqual([
      expect.objectContaining({ auto_share: true, is_emergency: true }),
    ]);
    expect(rows).toHaveLength(5);
    expect(requests).toEqual([
      'PATCH /rest/v1/customer_profiles', 'HEAD /rest/v1/trusted_contacts', 'POST /rest/v1/trusted_contacts',
    ]);
  });

  it('a copy as the fifth makes the app say it failed, without reaching its insert (why 00742 does not copy with 4)', async () => {
    seed(4);
    onProfileWrite = copyAna;
    expect(await installedEmergencySave(ANA)).toBe('failed');
    expect(requests).not.toContain('POST /rest/v1/trusted_contacts');
  });

  it('with 3 the copy is there and the app ignores the duplicate it gets: saved, one contact (B3)', async () => {
    seed(3);
    onProfileWrite = copyAna;
    expect(await installedEmergencySave(ANA)).toBe('saved');
    expect(requests).toContain('POST /rest/v1/trusted_contacts');
    expect(rows.filter((r) => r.phone === ANA.phone)).toEqual([
      expect.objectContaining({ id: 'copy', auto_share: false, is_emergency: true }),
    ]);
    expect(rows).toHaveLength(4);
  });

  it('with 4, a lost answer to the profile write: the retry says saved and adds one contact (B2)', async () => {
    seed(4);
    loseAnswerOf = 'PATCH /rest/v1/customer_profiles';
    expect(await installedEmergencySave(ANA)).toBe('failed');
    expect(rows).toHaveLength(4);
    expect(await installedEmergencySave(ANA)).toBe('saved');
    expect(rows.filter((r) => r.phone === ANA.phone)).toHaveLength(1);
    expect(rows).toHaveLength(5);
  });

  it('with 3, the second request lost after the copy: the retry says saved and adds nobody else (B4)', async () => {
    seed(3);
    onProfileWrite = () => {
      if (!rows.some((r) => r.phone === ANA.phone)) copyAna();
    };
    loseAnswerOf = 'HEAD /rest/v1/trusted_contacts';
    expect(await installedEmergencySave(ANA)).toBe('failed');
    expect(await installedEmergencySave(ANA)).toBe('saved');
    expect(rows.filter((r) => r.phone === ANA.phone)).toHaveLength(1);
    expect(rows).toHaveLength(4);
  });

  it('with a full list the app says it failed and adds nobody (B9)', async () => {
    seed(5);
    expect(await installedEmergencySave(ANA)).toBe('failed');
    expect(requests).not.toContain('POST /rest/v1/trusted_contacts');
    expect(rows).toHaveLength(5);
  });
});
