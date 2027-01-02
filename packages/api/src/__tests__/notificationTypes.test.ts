// ============================================================
// The notice types the apps know are the ones the server can store.
//
// NotificationType listed names nothing writes any more (ride_update, driver_assigned…), so both
// inboxes read their icon from a Record<string, …> and a new category had no icon until somebody
// saw the generic one. The type now lists what send-push accepts and what the CHECK of
// `notifications.type` lets in; the icon table is a Record over it, so a new type does not compile
// without its drawing.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPES } from '@tricigo/types';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const quoted = (sql: string) => [...sql.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]!);
const known = [...NOTIFICATION_TYPES].sort();

describe('NOTIFICATION_TYPES', () => {
  it('has every category send-push accepts', () => {
    const code = readFileSync(`${root}supabase/functions/send-push/index.ts`, 'utf8').replace(/\/\/.*$/gm, '');
    const accepted = /const VALID_CATEGORIES = new Set\(\[([\s\S]*?)\]\)/.exec(code)?.[1];
    expect(accepted).toBeDefined();
    expect(quoted(accepted!).filter((category) => !known.includes(category as never))).toEqual([]);
  });

  it('is the CHECK of notifications.type, as the newest migration left it', () => {
    const folder = `${root}supabase/migrations/`;
    const checks = readdirSync(folder).sort().flatMap((name) => {
      const sql = readFileSync(folder + name, 'utf8').replace(/--.*$/gm, '');
      return [...sql.matchAll(/ADD CONSTRAINT notifications_type_check\s+CHECK \(([\s\S]*?)\]?\)\);?/g)].map((m) => quoted(m[1]!));
    });
    expect(checks.length).toBeGreaterThan(1);
    expect(checks.at(-1)!.sort()).toEqual(known);
  });

  it('has each type once', () => {
    expect(new Set(NOTIFICATION_TYPES).size).toBe(NOTIFICATION_TYPES.length);
  });
});
