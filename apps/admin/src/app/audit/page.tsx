'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ClipboardList, ShieldCheck } from 'lucide-react';
import {
  adminService, isAuditUuid, validAuditDates, type AuditFilters, type AuditPerson,
} from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import type { AdminAction } from '@tricigo/types';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar } from '@/components/data/FilterBar';
import { PersonCell, PLATFORM_USER_ID } from '@/components/data/PersonCell';
import { PANEL_PAGE_SIZES, usePanelList } from '@/hooks/usePanelList';
import { formatAdminDate } from '@/lib/formatDate';
import { AUDIT_ACTION_LABEL, AUDIT_TARGET_LABEL, USER_ROLE_LABEL, labelFor } from '@/lib/labels';
import { usePanelRole } from '@/lib/panelRole';
import { usePanelCan } from '@/lib/usePanelCan';
import { attribution, targetHref } from './auditPresentation';
import { AuditChanges, useAuditMovements } from './AuditChanges';

const empty = { dateFrom: '', dateTo: '', adminId: '', action: '', targetType: '', targetId: '' };
const control = 'block h-10 w-full min-w-0 rounded-lg border border-line bg-surface px-2 text-sm text-ink focus:border-primary-500';
const link = 'text-primary-700 underline underline-offset-2 dark:text-primary-400';

export default function AuditPage() {
  const { role } = usePanelRole();
  const { can, ready } = usePanelCan();
  // A different role starts a fresh list, including drafts and pending lookups.
  return ready && can('audit.read') ? <AuditList key={role} /> : null;
}

function People({ query, choose }: { query: string; choose: (id: string, name: string) => void }) {
  const { t } = useTranslation('admin');
  const [retry, setRetry] = useState(0);
  const [people, setPeople] = useState<AuditPerson[] | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void adminService.searchAuditPeople(query, signal).then(
        rows => { if (!signal.aborted) setPeople(rows); },
        () => { if (!signal.aborted) setPeople(null); },
      );
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, retry]);

  if (people === undefined) return <p role="status">{t('audit.searching')}</p>;
  if (!people) return (
    <p role="alert">
      {t('audit.lookup_error')}{' '}
      <button type="button" className={link} onClick={() => { setPeople(undefined); setRetry(n => n + 1); }}>
        {t('common.retry')}
      </button>
    </p>
  );
  return (
    <div className="max-h-48 overflow-y-auto rounded-lg bg-surface" aria-live="polite">
      {!people.length && <p>{t('audit.lookup_empty')}</p>}
      {people.slice(0, 10).map(person => {
        const name = person.full_name?.trim() || person.id;
        const caption = [name, labelFor(t, USER_ROLE_LABEL, person.role), person.id.slice(0, 8)].join(' · ');
        return (
          <button key={person.id} type="button" className="block w-full break-words p-2 text-left hover:bg-surface-sunken"
            onClick={() => choose(person.id, caption)}>
            {caption}
          </button>
        );
      })}
      {people.length > 10 && <p>{t('audit.refine')}</p>}
    </div>
  );
}

function AuditFiltersForm({ initial, apply }: { initial: AuditFilters; apply: (filters: AuditFilters) => void }) {
  const { t } = useTranslation('admin');
  const [draft, setDraft] = useState({ ...empty, ...initial });
  const [name, setName] = useState(initial.adminId ?? '');
  const [invalid, setInvalid] = useState('');
  const term = name.trim();
  const adminId = draft.adminId || (isAuditUuid(term) ? term : '');
  function change(patch: Partial<typeof empty>) {
    setInvalid('');
    setDraft(prev => ({ ...prev, ...patch }));
  }
  function choose(id: string, caption: string) {
    setName(caption);
    change({ adminId: id });
  }

  return (
    <form className="flex flex-col gap-3 text-xs text-ink-muted" onSubmit={e => {
      e.preventDefault();
      if (!validAuditDates(draft)) return setInvalid(t('audit.invalid_range'));
      if (term && !adminId) return setInvalid(t('audit.choose_person'));
      setInvalid('');
      apply({ ...draft, adminId, targetId: draft.targetId.trim() });
    }}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div className="min-w-0">
          <label>
            {t('audit.person')}
            <input aria-label={t('audit.person')} placeholder={t('audit.person_hint')} className={control}
              autoComplete="off" value={name} onChange={e => choose('', e.target.value)} />
          </label>
          <button type="button" className={link + ' my-1'} onClick={() => choose(PLATFORM_USER_ID, t('people.platform'))}>
            {t('people.platform')}
          </button>
          {!adminId && term.length >= 2 && <People key={term} query={term} choose={choose} />}
        </div>
        {(['action', 'targetType'] as const).map(key => {
          const map = key === 'action' ? AUDIT_ACTION_LABEL : AUDIT_TARGET_LABEL;
          const label = t(key === 'action' ? 'audit.col_action' : 'audit.object_type');
          return (
            <label key={key} className="min-w-0">
              {label}
              <select className={control} aria-label={label} value={draft[key]} onChange={e => change({ [key]: e.target.value })}>
                <option value="">{t('audit.all')}</option>
                {Object.keys(map).map(code => <option key={code} value={code}>{labelFor(t, map, code)}</option>)}
              </select>
            </label>
          );
        })}
        <label className="min-w-0">
          {t('audit.object_id')}
          <input aria-label={t('audit.object_id')} className={control} value={draft.targetId}
            onChange={e => change({ targetId: e.target.value })} />
        </label>
        {(['dateFrom', 'dateTo'] as const).map(key => {
          const label = t(key === 'dateFrom' ? 'audit.filter_from' : 'audit.filter_to') + ' · ' + t('audit.cuba_time');
          return (
            <label key={key} className="min-w-0">
              {label}
              <input type="date" aria-label={label} className={control} value={draft[key]}
                onChange={e => change({ [key]: e.target.value })} />
            </label>
          );
        })}
      </div>
      {invalid && <p role="alert" className="text-red-700 dark:text-red-400">{invalid}</p>}
      <div className="flex flex-wrap justify-end gap-4">
        <button type="button" onClick={() => {
          setName('');
          setInvalid('');
          setDraft(empty);
          apply(empty);
        }}>{t('audit.clear_all')}</button>
        <button type="submit" className="rounded-lg bg-primary-700 px-4 py-2 font-medium text-white">{t('audit.apply')}</button>
      </div>
    </form>
  );
}

function AuditList() {
  const { t } = useTranslation('admin');
  const list = usePanelList<AuditFilters, AdminAction>(empty, adminService.getAdminActionsPage, adminService.getAdminActionsTotal);
  const active = Object.values(list.filters).filter(Boolean).length;
  const movements = useAuditMovements(list.rows);
  const columns: DataColumn<AdminAction>[] = [
    {
      id: 'action', header: t('audit.col_action'), primary: true,
      cell: a => (
        <div className="flex flex-col items-start gap-1">
          <span className="font-medium">{labelFor(t, AUDIT_ACTION_LABEL, a.action)}</span>
          {attribution(a).automatic && (
            <span className="rounded-full bg-sky-500/10 px-2 py-1 text-xs text-sky-700 dark:text-sky-400">{t('audit.automatic')}</span>
          )}
        </div>
      ),
    },
    {
      id: 'target', header: t('audit.col_target'), secondary: true,
      cell: a => {
        const href = targetHref(a);
        const content = (
          <>
            {labelFor(t, AUDIT_TARGET_LABEL, a.target_type)}
            <span className="block max-w-44 break-all font-mono text-xs">{a.target_id?.slice(0, 12)}{a.target_id?.length > 12 && '…'}</span>
          </>
        );
        return href ? <Link className={link} href={href}>{content}</Link> : content;
      },
    },
    {
      id: 'admin_id', header: t('audit.person'),
      cell: a => {
        const { caption } = attribution(a);
        return (
          <div className="flex flex-col gap-1">
            {caption && <span className="text-xs">{t(caption)}</span>}
            <PersonCell id={a.admin_id} person={a.actor} />
          </div>
        );
      },
    },
    {
      id: 'reason', header: t('audit.col_reason'),
      cell: a => <span className="line-clamp-3 max-w-56 break-words [overflow-wrap:anywhere]">{a.reason ?? t('audit.missing')}</span>,
    },
    {
      id: 'created_at', header: t('audit.col_date'), sortKey: 'created_at',
      cell: a => <time dateTime={a.created_at}>{formatAdminDate(a.created_at)}</time>,
    },
    {
      id: 'changes', header: t('audit.col_details'),
      cell: a => <AuditChanges row={a} {...movements} />,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-xs uppercase tracking-widest text-ink-subtle">{t('audit.page_eyebrow')}</p>
        <h1 className="font-display text-3xl font-semibold">{t('audit.title')}</h1>
        <p className="text-sm text-ink-muted">{t('audit.page_description')} {t('audit.current_identity')}</p>
      </div>
      <FilterBar activeFilterCount={active}>
        <AuditFiltersForm initial={list.filters} apply={list.filter} />
      </FilterBar>
      <DataTable
        className="[&_li_dl>div:has(details)]:col-span-full"
        columns={columns} rows={list.rows} keyField="id" loading={list.loading}
        error={list.error ? t('audit.load_error') : null} onRetry={list.refresh}
        empty={{
          icon: active ? ClipboardList : ShieldCheck,
          title: t(active ? 'audit.empty_filtered_title' : 'audit.empty_zero_title'),
          body: t(active ? 'audit.empty_filtered_body' : 'audit.empty_zero_body'),
        }}
        sort={list.sort} onSortChange={list.setSort}
        pagination={list.pagination} onPaginationChange={list.paginate} pageSizes={PANEL_PAGE_SIZES}
      />
    </div>
  );
}
