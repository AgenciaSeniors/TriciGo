import { useEffect, useMemo, useState } from 'react';
import { adminService, type AuditMovementEntry } from '@tricigo/api/services/admin';
import { formatCUP } from '@tricigo/utils';
import type { AdminAction } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { comparison } from './auditPresentation';

const financial = ['dispute_escalation_refunded', 'reverse_gift', 'approve_recharge'] as const;
type Financial = typeof financial[number];
const isFinancial = (action: string): action is Financial => (financial as readonly string[]).includes(action);

interface MovementResult {
  rows: AdminAction[];
  revision: number;
  entries: Map<string, AuditMovementEntry[]>;
}

// Each kind of movement has its own lookup and deadline, so a hung dispute read never hides
// a recharge that could be verified. The list owns the row array: a new query or role
// invalidates every kind synchronously.
function useMovementKind(rows: AdminAction[], action: Financial) {
  const subset = useMemo(() => rows.filter(row => row.action === action), [rows, action]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<MovementResult>();
  useEffect(() => {
    if (!subset.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    function finish(entries = new Map<string, AuditMovementEntry[]>()) {
      if (!signal.aborted) setResult({ rows: subset, revision, entries });
      clearTimeout(timer);
    }
    const timer = setTimeout(() => {
      finish();
      controller.abort();
    }, 8000);
    void adminService.getAuditMovements(subset, signal).then(finish, () => finish());
    return () => { clearTimeout(timer); controller.abort(); };
  }, [subset, revision]);
  return {
    entries: result?.rows === subset && result.revision === revision ? result.entries : undefined,
    retry: () => setRevision(n => n + 1),
  };
}

export function useAuditMovements(rows: AdminAction[]) {
  const kinds: Record<Financial, ReturnType<typeof useMovementKind>> = {
    dispute_escalation_refunded: useMovementKind(rows, 'dispute_escalation_refunded'),
    reverse_gift: useMovementKind(rows, 'reverse_gift'),
    approve_recharge: useMovementKind(rows, 'approve_recharge'),
  };
  return {
    // undefined while checking, null when the movement cannot be shown.
    movement(row: AdminAction): AuditMovementEntry[] | null | undefined {
      if (!isFinancial(row.action)) return null;
      const { entries } = kinds[row.action];
      return entries && (entries.get(row.id) ?? null);
    },
    retry(row: AdminAction) {
      if (isFinancial(row.action)) kinds[row.action].retry();
    },
  };
}

export function AuditChanges({ row, movement: lookup, retry }: { row: AdminAction } & ReturnType<typeof useAuditMovements>) {
  const { t } = useTranslation('admin');
  const movement = lookup(row);
  const { changes, withheld, proposed } = comparison(row, t);
  return (
    <div className="flex min-w-0 max-w-sm flex-col gap-2 text-xs [overflow-wrap:anywhere]">
      {row.action === 'adjust_wallet' && <span>{t('audit.ledger_unlinked')}</span>}
      {isFinancial(row.action) && (
        <div aria-live="polite" className="space-y-1">
          {movement === undefined ? t('audit.checking') : movement ? (
            <>
              <p className="font-medium">{t('audit.ledger_linked')}</p>
              {movement.map(entry => (
                <div key={entry.amount} className="rounded-md bg-surface-sunken p-2 tabular-nums">
                  <strong>{t(entry.amount > 0 ? 'audit.credit' : 'audit.debit')} {entry.amount > 0 && '+'}{formatCUP(entry.amount)}</strong>
                  <p>{t('audit.before')} {formatCUP(entry.before)}</p>
                  <p>{t('audit.after')} {formatCUP(entry.after)}</p>
                </div>
              ))}
            </>
          ) : (
            <>
              <p>{t('audit.amount_unknown')}</p>
              <button type="button" className="underline" onClick={() => retry(row)}>{t('common.retry')}</button>
            </>
          )}
        </div>
      )}
      <details>
        <summary className="cursor-pointer font-medium text-primary-700 dark:text-primary-400">{t('audit.changes')}</summary>
        <dl className="mt-2 space-y-3">
          {changes.map(change => (
            <div key={change.key}>
              <dt className="font-semibold">{change.label}</dt>
              <dd className="grid gap-1 lg:grid-cols-2">
                <div><span className="block text-ink-muted">{t('audit.before')}</span>{change.before}</div>
                <div><span className="block text-ink-muted">{t(proposed ? 'audit.proposed' : 'audit.after')}</span>{change.after}</div>
              </dd>
            </div>
          ))}
          {withheld && <div><dt>{t('audit.protected')}</dt></div>}
          {!changes.length && !withheld && <div><dt>{t('audit.missing')}</dt></div>}
          <div>
            <dt className="font-semibold">{t('audit.col_reason')}</dt>
            <dd className="whitespace-pre-wrap">{row.reason ?? t('audit.missing')}</dd>
          </div>
          <div>
            <dt>{t('audit.object_id')}</dt>
            <dd className="select-all break-all font-mono">{row.target_id}</dd>
          </div>
          <div>
            <dt>{t('audit.person_id')}</dt>
            <dd className="select-all break-all font-mono">{row.admin_id}</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}
