'use client';

import { useId, useMemo, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { csvCell, cubaTimeZone, utcIsoToHavanaLocal } from '@tricigo/utils';
import { useShownAddress } from '@/lib/useShownAddress';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Fields, FieldPair, SelectField, TextField } from '../ui/Field';
import { Card, Group, List, Row } from '../ui/Group';
import { RepeatParcel, type HistoryContext as Context, type RepeatFlow } from './RepeatParcel';

type Label = { id: string; name: string };
type Shipment = {
  businessId: string;
  reference: string;
  createdAt: string;
  status: 'active' | 'cancelled' | 'completed';
  employee: Label;
  branch: Label;
  canRepeat?: boolean;
};

type Props = {
  context: Context;
  repeat?: RepeatFlow;
  /** One complete, authorized list tagged when the read started. Each read gets a new contextId. */
  snapshot: 'loading' | 'failed' | (Context & { items: readonly Shipment[]; canExport?: boolean });
};

export function ShipmentHistory({ context, snapshot, repeat }: Props) {
  const { t } = useTranslation('web');
  // Never leave staff names in select options after a switch or failed refresh.
  const current = typeof snapshot !== 'string' && context.businessId && context.operatorId && context.contextId
    && snapshot.businessId === context.businessId && snapshot.operatorId === context.operatorId
    && snapshot.contextId === context.contextId
    && snapshot.items.every(item => item.businessId === context.businessId
      && /(?:Z|[+-]\d{2}:\d{2})$/i.test(item.createdAt) && Number.isFinite(Date.parse(item.createdAt)));
  if (current && snapshot.items.length) {
    return <HistoryList key={JSON.stringify([context.businessId, context.operatorId, context.contextId])}
      items={snapshot.items} context={context} repeat={repeat} canExport={snapshot.canExport === true} />;
  }
  const message = snapshot === 'loading' ? t('shipment_history.loading')
    : current ? t('shipment_history.empty') : t('shipment_history.failed');
  return (
    <Group title={t('shipment_history.title')}>
      <Card padded><span role="status">{message}</span></Card>
    </Group>
  );
}

const initial = { from: '', to: '', employee: '', branch: '', status: '' };

const canRepeat = (row: Shipment) => row.canRepeat === true && (row.status === 'completed' || row.status === 'cancelled');

function HistoryList({ items, canExport, repeat, context }: Pick<Props, 'repeat' | 'context'> & {
  items: readonly Shipment[]; canExport: boolean;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownName } = useShownAddress();
  const id = useId();
  const [filter, setFilter] = useState(initial);
  const labels = {
    active: t('shipment_history.active'),
    cancelled: t('shipment_history.cancelled'),
    completed: t('shipment_history.completed'),
  };
  const { rows, employees, branches } = useMemo(() => {
    const employees = new Map<string, string>();
    const branches = new Map<string, string>();
    const rows = items.map(item => {
      employees.set(item.employee.id, item.employee.name);
      branches.set(item.branch.id, shownName(item.branch.name));
      const date = new Date(item.createdAt);
      const local = utcIsoToHavanaLocal(item.createdAt);
      const time = date.toLocaleString(i18n.language, {
        timeZone: cubaTimeZone(date), dateStyle: 'medium', timeStyle: 'short',
      });
      return { ...item, local, day: local.slice(0, 10), time, instant: date.getTime() };
    });
    rows.sort((a, b) => b.instant - a.instant);
    return { rows, employees, branches };
  }, [items, shownName, i18n.language]);

  const inverted = filter.to !== '' && filter.from > filter.to;
  const results = rows.filter(row =>
    (!filter.from || row.day >= filter.from) && (!filter.to || row.day <= filter.to)
    && (!filter.employee || row.employee.id === filter.employee)
    && (!filter.branch || row.branch.id === filter.branch)
    && (!filter.status || row.status === filter.status));

  if (repeat?.selection) {
    const row = results.find(r => r.reference === repeat.selection?.reference && canRepeat(r));
    return <RepeatParcel context={context} flow={repeat} branch={row?.branch} />;
  }

  // Only the current visible fields are exported. No backing IDs or raw place names.
  function download() {
    if (!canExport || !results.length) return;
    const table = [
      [t('shipment_history.reference'), t('shipment_history.created'), t('shipment_history.employee'),
        t('shipment_history.branch'), t('shipment_history.status')],
      ...results.map(row => [
        row.reference, row.local.replace('T', ' '), row.employee.name, shownName(row.branch.name), labels[row.status],
      ]),
    ];
    const csv = table.map(line => line.map(csvCell).join(',')).join('\r\n');
    const file = new Blob(['\uFEFF', csv, '\r\n'], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(file);
    try {
      link.href = url;
      link.download = 'tricigo.csv';
      document.body.appendChild(link);
      link.click();
    } finally {
      link.remove();
      URL.revokeObjectURL(url);
    }
  }

  return (
    <>
      <Group title={t('shipment_history.filters')}>
        <Card padded>
          <Fields>
            <FieldPair>
              <TextField type="date" id={id + '-from'} label={t('shipment_history.from')} value={filter.from}
                onChange={e => setFilter({ ...filter, from: e.target.value })} />
              <TextField type="date" id={id + '-to'} label={t('shipment_history.to')} value={filter.to}
                onChange={e => setFilter({ ...filter, to: e.target.value })}
                error={inverted ? t('shipment_history.inverted') : undefined} />
            </FieldPair>
            <FieldPair>
              <SelectField id={id + '-employee'} label={t('shipment_history.employee')} value={filter.employee}
                onChange={e => setFilter({ ...filter, employee: e.target.value })}>
                <option value="">{t('shipment_history.everyone')}</option>
                {Array.from(employees, ([value, name]) => <option key={value} value={value}>{name}</option>)}
              </SelectField>
              <SelectField id={id + '-branch'} label={t('shipment_history.branch')} value={filter.branch}
                onChange={e => setFilter({ ...filter, branch: e.target.value })}>
                <option value="">{t('shipment_history.anywhere')}</option>
                {Array.from(branches, ([value, name]) => <option key={value} value={value}>{name}</option>)}
              </SelectField>
              <SelectField id={id + '-status'} label={t('shipment_history.status')} value={filter.status}
                onChange={e => setFilter({ ...filter, status: e.target.value })}>
                <option value="">{t('shipment_history.all')}</option>
                {Object.entries(labels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </SelectField>
            </FieldPair>
            <FieldPair>
              <Button onClick={() => setFilter(initial)}>{t('shipment_history.clear')}</Button>
              {canExport && results.length > 0 && (
                <Button onClick={download}>{t('shipment_history.download')}</Button>
              )}
            </FieldPair>
          </Fields>
        </Card>
      </Group>
      {!inverted && <Group title={t('shipment_history.title')}>
        {results.length ? (
          <List label={t('shipment_history.title')}>
            {results.map(row => (
              <Row key={row.reference} title={<>{row.reference} · <time dateTime={row.createdAt}>{row.time}</time></>}
                detail={<>{shownName(row.branch.name)} · {row.employee.name}</>}
                end={repeat && canRepeat(row) && (
                  <Button onClick={() => repeat.onSelect(row.reference)}>
                    {t('repeat_parcel.action', { reference: row.reference })}
                  </Button>
                )}
                state={<Badge tone={row.status === 'completed' ? 'green' : row.status === 'active' ? 'orange' : 'neutral'}>
                  {labels[row.status]}
                </Badge>} />
            ))}
          </List>
        ) : <Card padded><span role="status">{t('shipment_history.no_matches')}</span></Card>}
      </Group>}
    </>
  );
}
