'use client';

/**
 * Who blocked, unblocked, suspended, approved or rejected a person, when and why (TG-139). The
 * reason support had to write was stored and shown nowhere.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { accountOpsService, type AccountAction, type AccountHistoryEntry } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { formatAdminDate } from '@/lib/formatDate';

type Entries = AccountHistoryEntry[] | null;

/** The history, newest first. Null while it loads, when it fails, or before 00738 is applied. */
export function useAccountHistory(userId: string | undefined): { entries: Entries; reload: () => void } {
  const [entries, setEntries] = useState<Entries>(null);
  // Only the latest read may write: the one after an action must win over the page's first one.
  const latest = useRef(0);
  const reload = useCallback(() => {
    if (!userId) return;
    const seq = ++latest.current;
    accountOpsService
      .getHistory(userId)
      .then((next) => {
        if (seq === latest.current) setEntries(next);
      })
      .catch(() => {
        // Keep what is shown: the history never stops the page.
      });
  }, [userId]);
  useEffect(() => {
    setEntries(null);
    reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);
  return { entries, reload };
}

/** The decision that left the account as it is now: the newest entry of that action. */
export function lastDecision(entries: Entries, action: AccountAction): AccountHistoryEntry | null {
  return entries?.find((e) => e.action === action) ?? null;
}

/** The red box under the name of a blocked or suspended person. Says what it knows, at least the title. */
export function AccountStoppedNotice({ title, at, by, reason }: {
  title: string;
  at?: string | null;
  by?: string | null;
  reason?: string | null;
}) {
  const { t } = useTranslation('admin');
  const details = [
    at ? formatAdminDate(at) : null,
    by ? t('account_history.by', { name: by }) : null,
  ].filter(Boolean).join(' · ');
  return (
    <div role="status" className="mb-6 rounded-xl bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-400">
      <p className="font-semibold">{title}</p>
      {details && <p>{details}</p>}
      {reason && <p className="mt-1 whitespace-pre-line">{t('account_history.reason', { reason })}</p>}
    </div>
  );
}

export function AccountHistoryCard({ entries, className = '' }: { entries: Entries; className?: string }) {
  const { t } = useTranslation('admin');
  if (entries === null) return null;
  return (
    <section className={`rounded-xl border border-line bg-surface-elevated p-6 ${className}`}>
      <h2 className="mb-4 text-lg font-bold">{t('account_history.title')}</h2>
      {entries.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('account_history.empty')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {entries.map((e) => (
            <li key={`${e.created_at}:${e.action}`} className="py-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium text-ink">{t(`account_history.action_${e.action}`)}</span>
                <span className="text-xs text-ink-subtle">{formatAdminDate(e.created_at)}</span>
              </div>
              <p className="text-ink-muted">{t('account_history.by', { name: e.actor_name ?? t('account_history.no_name') })}</p>
              {e.reason && <p className="whitespace-pre-line text-ink-muted">{t('account_history.reason', { reason: e.reason })}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
