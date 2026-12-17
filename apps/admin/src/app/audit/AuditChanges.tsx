import { useEffect, useState } from 'react';
import { adminService, type AuditMovementEntry } from '@tricigo/api/services/admin';
import { formatCUP } from '@tricigo/utils';
import type { AdminAction } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { comparison } from './auditPresentation';

const financial = new Set(['dispute_escalation_refunded', 'reverse_gift', 'approve_recharge']);

interface MovementResult {
  rows: AdminAction[];
  revision: number;
  entries: Map<string, AuditMovementEntry[]>;
}

// The list owns the row array. A new query or role invalidates it synchronously.
export function useAuditMovements(rows: AdminAction[]) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<MovementResult>();
  useEffect(() => {
    if (!rows.some(row => financial.has(row.action))) return;
    const controller = new AbortController();
    const { signal } = controller;
    function finish(entries = new Map<string, AuditMovementEntry[]>()) {
      if (!signal.aborted) setResult({ rows, revision, entries });
      clearTimeout(timer);
    }
    const timer = setTimeout(() => {
      finish();
      controller.abort();
    }, 8000);
    void adminService.getAuditMovements(rows, signal).then(finish, () => finish());
    return () => { clearTimeout(timer); controller.abort(); };
  }, [rows, revision]);
  return {
    entries: result?.rows === rows && result.revision === revision ? result.entries : undefined,
    retry: () => setRevision(n => n + 1),
  };
}

export function AuditChanges({ row, entries, retry }: { row: AdminAction } & ReturnType<typeof useAuditMovements>) {
  const { t } = useTranslation('admin');
  const movement = entries?.get(row.id);
  const { changes, withheld, proposed } = comparison(row, t);
  return (
    <div className="flex min-w-0 max-w-sm flex-col gap-2 text-xs [overflow-wrap:anywhere]">
      {row.action === 'adjust_wallet' && <span>{t('audit.ledger_unlinked')}</span>}
      {financial.has(row.action) && (
        <div aria-live="polite" className="space-y-1">
          {!entries ? t('audit.checking') : movement ? (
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
              <button type="button" className="underline" onClick={retry}>{t('common.retry')}</button>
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
