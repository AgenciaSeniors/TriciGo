'use client';

// The shipments of a business (TG-446, S12). The server says which ones this person reads, filters them and
// gives them in pages (00872): an admin all of them, anybody else the ones they asked for or follow.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { businessDeliveryService, businessService, type BusinessShipment, type BusinessShipmentCursor, type BusinessShipmentDetail, type BusinessShipmentFilters, type BusinessShipmentState, type MyBusiness } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatTRC, utcIsoToHavanaLocal } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Fields, FieldPair, SelectField, TextField } from '@/components/ui/Field';
import { Card, Group, List, Row } from '@/components/ui/Group';
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { useRead, useReadEvery } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';
import { ShipmentDetail } from './ShipmentDetail';
import { codeOf, NO_LONGER_ALLOWED } from './shipmentErrors';
import { saveFile, shipmentsCsv } from './shipmentsCsv';
import { inList, isOld, readParcelStates, shipmentBadge } from './shopParcel';

const PAGE = 50;
/** The most the server gives at once. */
const MOST = 200;
/** How often one on its way is looked at. */
const READ_MS = 30_000;
const STATES: readonly BusinessShipmentState[] = ['active', 'completed', 'canceled'];
export const WITH_TIME: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' };

type Written = { from: string; to: string; employeeId: string; state: '' | BusinessShipmentState; pickupId: string };
const ALL: Written = { from: '', to: '', employeeId: '', state: '', pickupId: '' };
const asked = (written: Written): BusinessShipmentFilters => ({
  from: written.from || null, to: written.to || null, employeeId: written.employeeId || null, state: written.state || null, pickupId: written.pickupId || null,
});

export function ShipmentList({ userId, business, canRepeat, inProgress, onEnded, onRepeat, onStale }: {
  userId: string;
  business: MyBusiness;
  /** This person may ask for shipments here. */
  canRepeat: boolean;
  /** They have one on its way: another one has to wait. */
  inProgress: boolean;
  onEnded: (rideId: string) => void;
  onRepeat: (shipment: BusinessShipmentDetail) => void;
  /** They do not work here any more. */
  onStale: () => void;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const id = useId();
  const manages = business.role === 'admin';
  const [written, setWritten] = useState(ALL);
  const inverted = !!written.from && !!written.to && written.from > written.to;
  const filtered = Object.values(written).some(Boolean);
  /** They take a whole screen of a phone: the shipments come first. */
  const [filtering, setFiltering] = useState(false);

  const people = useRead(manages ? business.id : null, businessService.getPeople);
  const places = useRead(business.id, businessService.getPickups);
  /** Places out of use, and people the list of today does not have: known by their shipments. */
  const seen = useRef({ places: new Map<string, string>(), people: new Map<string, string>() });

  /** How many rows are on the page: a page more each time, and the same ones again when it is read later. */
  const wanted = useRef(PAGE);
  const stale = useRef(onStale);
  stale.current = onStale;
  const list = useRead(inverted ? null : JSON.stringify([userId, business.id, written]), async () => {
    const rows: BusinessShipment[] = [];
    let next: BusinessShipmentCursor | null = null;
    try {
      do {
        const page = await businessDeliveryService.listShipments(business.id, asked(written), next, Math.min(wanted.current - rows.length, MOST));
        rows.push(...page.shipments);
        next = page.next;
      } while (next && rows.length < wanted.current);
    } catch (err) {
      if (NO_LONGER_ALLOWED.includes(codeOf(err))) stale.current();
      throw err;
    }
    for (const row of rows) {
      if (row.pickup_id && row.pickup_name) seen.current.places.set(row.pickup_id, row.pickup_name);
      if (row.requested_by_name) seen.current.people.set(row.requested_by, row.requested_by_name);
    }
    return { rows, parcels: await readParcelStates(rows.map((row) => row.ride_id)), more: next !== null };
  }, { refresh: true });
  const change = (next: Partial<Written>) => { before.current = null; wanted.current = PAGE; setWritten((now) => ({ ...now, ...next })); };

  const { reload } = list;
  const unread = list.data !== undefined && list.data.rows.length > 0 && !list.data.parcels;
  // One whose parcel is not known, or is about to go back to the shop, is not over either.
  const moving = unread || list.data?.rows.some((row) => {
    const parcel = inList(list.data?.parcels, row.ride_id);
    return row.state === 'active' || parcel?.state === 'return_authorized' || isOld(row.status, parcel);
  }) === true;
  useReadEvery(list, moving ? READ_MS : null);

  const [open, setOpen] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const landing = useRef<HTMLLIElement>(null);
  const filters = useRef<HTMLButtonElement>(null);
  /** The rows there were when one page more was asked for: the first new one takes the focus. */
  const before = useRef<number | null>(null);
  const shown = list.data?.rows;
  useEffect(() => {
    const first = before.current !== null && shown?.[before.current];
    if (!first) return;
    before.current = null;
    setFrom(first.ride_id);
  }, [shown]);
  useEffect(() => { if (!open && from) landing.current?.focus(); }, [open, from]);
  const close = useCallback(() => { setFrom(open); setOpen(null); void reload(); }, [open, reload]);

  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const [saving, setSaving] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const once = useOneAtATime();
  /** All of them, and not only the page: the server is asked again who reads them. */
  const save = () => once(async () => {
    setSaving(true);
    setNotSaved(false);
    try {
      const rows = await businessDeliveryService.allShipments(business.id, asked(written));
      const parcels = await readParcelStates(rows.map((row) => row.ride_id));
      // Without it the file would say «finished» of all of them.
      if (!parcels) throw new Error('the parcels were not read');
      // Another business, or another person, is on the page by now.
      if (!here.current) return;
      const day = utcIsoToHavanaLocal(new Date().toISOString()).slice(0, 10);
      saveFile(`${t('business_shipments.file')}-${day}.csv`, shipmentsCsv(rows, { parcels, t, language: i18n.language, charges: manages, shownAddress }));
    } catch (err) {
      console.error('The shipments were not saved:', err);
      setNotSaved(true);
      if (NO_LONGER_ALLOWED.includes(codeOf(err))) stale.current();
    } finally {
      setSaving(false);
    }
  });

  if (open) {
    return (
      <ShipmentDetail
        key={open}
        rideId={open}
        userId={userId}
        businessId={business.id}
        manages={manages}
        repeat={!canRepeat ? 'no' : inProgress ? 'later' : 'yes'}
        onEnded={onEnded}
        onRepeat={onRepeat}
        onOpen={setOpen}
        onBack={close}
      />
    );
  }

  const named = (known: Map<string, string>, now: readonly { id: string; name: string }[]) => [...new Map([...known, ...now.map((one) => [one.id, one.name] as const)])].sort((a, b) => a[1].localeCompare(b[1]));
  const former = new Set(people.data?.filter((one) => !one.works).map((one) => one.id));
  const rows = list.data?.rows ?? [];

  return (
    <>
      <div className={`${styles.buttons} ${styles.pageNotice}`}>
        <Button ref={filters} small aria-expanded={filtering} aria-controls={`${id}-filters`} onClick={() => setFiltering(!filtering)}>{t('business_shipments.filters')}</Button>
        {filtered && <Button small onClick={() => { filters.current?.focus(); wanted.current = PAGE; setWritten(ALL); }}>{t('business_shipments.clear')}</Button>}
      </div>
      <div id={`${id}-filters`} hidden={!filtering} className={styles.pageNotice}>
        <Card padded>
          <Fields>
            <FieldPair>
              <TextField id={`${id}-from`} type="date" label={t('business_shipments.from')} value={written.from} onChange={(e) => change({ from: e.target.value })} />
              <TextField id={`${id}-to`} type="date" label={t('business_shipments.to')} value={written.to} onChange={(e) => change({ to: e.target.value })} error={inverted ? t('business_shipments.inverted') : undefined} />
            </FieldPair>
            <FieldPair>
              <SelectField id={`${id}-state`} label={t('business_shipments.state')} value={written.state} onChange={(e) => change({ state: e.target.value as Written['state'] })}>
                <option value="">{t('business_shipments.any_state')}</option>
                {STATES.map((one) => <option key={one} value={one}>{t(`business_shipments.state_${one}`)}</option>)}
              </SelectField>
              <SelectField id={`${id}-branch`} label={t('business_shipments.branch')} value={written.pickupId} onChange={(e) => change({ pickupId: e.target.value })}>
                <option value="">{t('business_shipments.any_branch')}</option>
                {named(seen.current.places, places.data ?? []).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </SelectField>
              {manages && (
                <SelectField id={`${id}-person`} label={t('business_shipments.employee')} value={written.employeeId} onChange={(e) => change({ employeeId: e.target.value })}>
                  <option value="">{t('business_shipments.anybody')}</option>
                  {named(seen.current.people, people.data ?? []).map(([value, name]) => (
                    <option key={value} value={value}>{former.has(value) ? t('business_shipments.former', { name: name || t('business_shipments.no_name') }) : name || t('business_shipments.no_name')}</option>
                  ))}
                </SelectField>
              )}
            </FieldPair>
          </Fields>
        </Card>
      </div>
      {!inverted && (
        <Group
          title={t('business_shipments.title')}
          action={rows.length > 0 && <Button small busy={saving} onClick={() => { void save(); }}>{t(saving ? 'business_shipments.saving' : 'business_shipments.save')}</Button>}
        >
          {notSaved && <FormMessage tone="error">{t('business_shipments.not_saved')}</FormMessage>}
          {list.stale && <FormMessage tone="error">{t('business_shipments.stale')}</FormMessage>}
          {unread && <WebErrorState compact title={t('business_parcel.list_failed')} onRetry={reload} retrying={list.busy} />}
          {list.failed ? (
            <WebErrorState compact title={t('business_shipments.failed')} onRetry={reload} retrying={list.busy} />
          ) : !list.data ? (
            <WebSkeletonRows count={4} />
          ) : rows.length === 0 ? (
            <StateMessage icon="box" title={t(filtered ? 'business_shipments.no_match' : 'business_shipments.empty')} description={t(filtered ? 'business_shipments.no_match_text' : 'business_shipments.empty_text')} />
          ) : (
            <>
              <List label={t('business_shipments.title')}>
                {rows.map((row) => {
                  const state = shipmentBadge(row.status, inList(list.data?.parcels, row.ride_id));
                  return (
                  <Row
                    key={row.ride_id}
                    ref={row.ride_id === from ? landing : undefined}
                    onPress={() => setOpen(row.ride_id)}
                    title={row.recipient_name || t('business_shipments.no_name')}
                    detail={(
                      <>
                        {shownAddress(row.dropoff_address ?? '')}<br />
                        {[
                          formatProfileDate(row.requested_at, i18n.language, WITH_TIME),
                          row.pickup_name,
                          manages && (row.requested_by_name || t('business_shipments.no_name')),
                          row.state !== 'canceled' && row.pickup_id !== null && formatTRC(row.charged_cup ?? row.fare_cup),
                        ].filter(Boolean).join(' · ')}
                      </>
                    )}
                    state={<Badge tone={state.tone}>{t(state.textKey)}</Badge>}
                  />
                  );
                })}
              </List>
              {list.data.more && (
                <div className={styles.after}>
                  <Button wide busy={list.busy} onClick={() => { before.current = rows.length; wanted.current = rows.length + PAGE; void reload(); }}>{t('business_shipments.more')}</Button>
                </div>
              )}
            </>
          )}
        </Group>
      )}
    </>
  );
}
