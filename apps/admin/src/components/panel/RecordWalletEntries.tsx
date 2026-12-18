'use client';

import { useCallback, useState } from 'react';
import { adminService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP } from '@tricigo/utils';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { usePanelRole } from '@/lib/panelRole';
import { useRecordSection } from '@/hooks/useRecordSection';
import { formatAdminDate } from '@/lib/formatDate';
import { RecordSectionState } from './RecordSectionState';
import { RecordPagination } from './RecordRides';

type AccountType = 'customer_cash' | 'tricicoin';
export function RecordWalletEntries({ userId, driver = false, driverRecord = false, refreshKey }: { userId: string; driver?: boolean; driverRecord?: boolean; refreshKey?: unknown }) {
  return <WalletHistory key={`${userId}:${driverRecord}`} userId={userId} driver={driver} driverRecord={driverRecord} refreshKey={refreshKey} />;
}
function WalletHistory({ userId, driver, driverRecord, refreshKey }: { userId: string; driver: boolean; driverRecord: boolean; refreshKey?: unknown }) {
  const { t } = useTranslation('admin');
  const { role, loading } = usePanelRole();
  const allowed = !loading && (role === 'admin' || role === 'super_admin' || role === 'operator');
  const [accountType, setAccountType] = useState<AccountType>(driverRecord ? 'tricicoin' : 'customer_cash');
  const [page, setPage] = useState(0);
  const read = useCallback(() => { void refreshKey; return adminService.getRecordWalletEntries(userId, accountType, page); }, [userId, accountType, page, refreshKey]);
  const state = useRecordSection(`${role}:${userId}:${accountType}:${page}`, read, allowed);
  const money = (value: number) => accountType === 'customer_cash' ? formatCUP(value) : `${value.toLocaleString('es-CU')} TRC`;
  return <SectionCard title={t('records.wallet_entries')}>
    {!allowed ? <RecordSectionState /> : <>
      {!driverRecord && <label className="mb-3 flex items-center gap-2">{t('records.account')}<select value={accountType} onChange={event => { setAccountType(event.target.value as AccountType); setPage(0); }}>
        <option value="customer_cash">{t('records.customer_cash')}</option>
        {driver && <option value="tricicoin">{t('records.tricicoin')}</option>}
      </select></label>}
      {state.loading || state.unavailable ? <RecordSectionState loading={state.loading} retry={state.retry} /> : !state.data?.account ?
        <p>{t('records.no_wallet')}</p> : !state.data.entries.length ? <p>{t(page === 0 ? 'records.no_entries' : 'records.history_end')}</p> :
        <ul className="divide-y divide-line">{state.data.entries.map(entry => <li key={entry.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm">
          <div><p>{formatAdminDate(entry.created_at)}</p><p>{entry.transaction?.description || (entry.transaction ? t('records.entry') : t('panel_view.not_available'))}</p>
            {entry.transaction && <span className="font-mono text-xs text-ink-muted">{entry.transaction.id.slice(0, 8)}</span>}</div>
          <div className="text-right tabular-nums"><p>{entry.amount > 0 ? '+' : ''}{money(entry.amount)}</p><p className="text-xs text-ink-muted">{t('records.balance_after')}: {money(entry.balance_after)}</p></div>
        </li>)}</ul>}
      <RecordPagination page={page} next={state.data?.entries.length === 20} loading={state.loading} onPage={setPage} />
    </>}
  </SectionCard>;
}
