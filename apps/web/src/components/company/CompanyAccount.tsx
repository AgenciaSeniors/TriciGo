'use client';

// One company of /profile/corporate: its balance, its ride rules, who can use
// it, and what it spent. Each part reads on its own (TG-17): a read that
// failed says so, and never shows as 0, as "sin empleados" or as a request form.

import { useEffect, useRef, useState } from 'react';
import { AppError, businessService, CORPORATE_RIDES_CHANGED, corporateService, isBillingCountryNeeded, isCardRegionRefusal, walletService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { CorporateAccount, CorporateEmployeeRole, CorporateEmployeeWithUser } from '@tricigo/types';
import { checkRechargeAmount, CORPORATE_RIDE_KINDS, corporateAllowedKinds, cubaTimeZone, formatPhoneForDisplay, formatTRC, getErrorMessage, removedPersonRidesText, type CompanyOpenRides } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { CardCountrySelect, useAccountCardCountry } from '@/components/CardCountrySelect';
import { FormButton, FormField, FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeleton, WebSkeletonRows } from '@/components/WebSkeleton';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Choices, ManyChoices } from '@/components/ui/Choice';
import { CheckField, FieldPair, Fields, SelectField, TextField } from '@/components/ui/Field';
import { Card, Figures, Group, List, Row } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate, formatProfileHour } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { CompanyInvitations } from './CompanyInvitations';
import { CompanyPlaces } from './CompanyPlaces';
import { downloadInvoice } from './downloadInvoice';
import { PersonForm } from './PersonForm';
import { useBookers } from './useBookers';
import type { CompanyRecharge } from './useCompanyRecharge';

export type CompanyWithRole = CorporateAccount & { role: CorporateEmployeeRole };
type Policies = Pick<CorporateAccount, 'monthly_budget_trc' | 'per_ride_cap_trc' | 'allowed_service_types' | 'allowed_hours_start' | 'allowed_hours_end'>;

const STATUS: Record<string, { tone: BadgeTone; key: string }> = {
  approved: { tone: 'green', key: 'status_active' },
  suspended: { tone: 'red', key: 'status_suspended' },
  rejected: { tone: 'red', key: 'status_rejected' },
};
const PENDING = { tone: 'amber', key: 'status_pending' } as const;
/** What the server takes for a company (create-netopia-payment-intent). */
const USD = { min: 100, max: 10_000 };
/** The people it shows first, and how many more each "Ver más" brings: as the other lists of the account. */
const PEOPLE = 20;

export function CompanyAccount({ account, userId, credited, recharged, canPay, recharge, onPolicies }: {
  account: CompanyWithRole;
  userId: string;
  /** A recharge was just credited, of this company or of another one of theirs. */
  credited: boolean;
  /** It was of this one. */
  recharged: boolean;
  /** No new payment while the last one can still be charged (TG-133). */
  canPay: boolean;
  /** One for all the companies of the page. */
  recharge: CompanyRecharge;
  onPolicies: (policies: Policies) => void;
}) {
  const { t } = useTranslation('web');
  const isAdmin = account.role === 'admin';
  const status = STATUS[account.status] ?? PENDING;
  // A business of the pilot keeps its places, invites its people (00842) and says who asks for
  // shipments (00843).
  const pilot = useRead(isAdmin ? account.id : null, businessService.isPilot);
  return (
    <>
      <section aria-labelledby={`company-${account.id}`} className={styles.group}>
        <div className={`${styles.cardHead} ${styles.companyHead}`}>
          <h2 id={`company-${account.id}`} className={styles.companyName}>{account.name}</h2>
          <Badge tone={status.tone}>{t(status.key)}</Badge>
        </div>
        {/* A credited recharge starts it over: the balance of before is known to be old, and must not stay if the read fails. */}
        {isAdmin && <Balance key={String(credited)} accountId={account.id} userId={userId} recharged={recharged} canPay={canPay} recharge={recharge} />}
        <div className={isAdmin ? styles.after : undefined}>
          <List>
            <Row
              icon="phone"
              title={t('corporate_contact')}
              detail={
                <>
                  <span className={styles.line}>{formatPhoneForDisplay(account.contact_phone)}</span>
                  {account.contact_email && <span className={styles.line}>{account.contact_email}</span>}
                </>
              }
            />
          </List>
        </div>
      </section>
      <PolicyGroup account={account} isAdmin={isAdmin} onSaved={onPolicies} />
      {pilot.data && <CompanyPlaces accountId={account.id} />}
      <Employees account={account} userId={userId} isAdmin={isAdmin} pilot={pilot.data} pilotUnread={pilot.failed} />
      {isAdmin && <Month accountId={account.id} userId={userId} since={account.created_at} />}
      {isAdmin && <RecentRides accountId={account.id} />}
    </>
  );
}

function Balance({ accountId, userId, recharged, canPay, recharge }: { accountId: string; userId: string; recharged: boolean; canPay: boolean; recharge: CompanyRecharge }) {
  const { t } = useTranslation('web');
  const balance = useRead(accountId, walletService.getCorporateBalance, { refresh: true });
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<{ field: 'amount' | 'country' | null; text: string } | null>(null);
  const sending = recharge.sending === accountId;
  // The card of the administrator who pays, which can be from another country than their phone (TG-491).
  const card = useAccountCardCountry(userId, sending);
  /** The payment of another company is being opened. */
  const waiting = recharge.sending !== null && !sending;

  const box = useRef<HTMLDivElement>(null);
  // "Reintentar" goes away when the balance comes: the focus stays on it, not at the top of the page.
  const retry = async () => {
    if (await balance.reload() !== 'shown') return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || box.current?.contains(focused)) box.current?.focus();
  };

  // Once it is said: while the payment was being opened, the field could not take the focus.
  useEffect(() => {
    if (error?.field === 'country') document.getElementById(`recharge-country-${accountId}`)?.focus();
  }, [error, accountId]);

  const pay = async () => {
    if (recharge.sending !== null || !canPay) return;
    // "10,000" is not read as 10: an amount with a thousands separator is refused, never turned into another one.
    const { amountUsd: usd } = checkRechargeAmount(amount, USD);
    if (usd === null) {
      setError({ field: 'amount', text: t('corporate_recharge_invalid_range') });
      return;
    }
    if (!card.payment) {
      setError({ field: 'country', text: t('common:wallet.card_country_required') });
      return;
    }
    setError(null);
    try {
      await recharge.pay(accountId, usd, card.payment);
    } catch (err) {
      // The country on the form is not the one of the phone any more: it shows it, or asks for it.
      if (isBillingCountryNeeded(err)) {
        card.refused(err.country);
        setError({ field: 'country', text: err.country ? t('common:wallet.card_country_changed') : t('common:wallet.card_country_required') });
        return;
      }
      console.error('Company recharge not started:', err);
      setError({ field: null, text: isCardRegionRefusal(err) ? t('wallet.recharge_error_region') : getErrorMessage(err) });
    }
  };

  return (
    <div ref={box} tabIndex={-1} className={styles.focusBox}>
      <Card padded>
        {balance.failed ? (
          <WebErrorState compact title={t('corporate_balance_load_error')} onRetry={() => { void retry(); }} retrying={balance.busy} />
        ) : (
          <div className={styles.cardHead}>
            <dl className={styles.amount}>
              <dt>{t('corporate_balance')}</dt>
              <dd>
                {balance.data === undefined
                  ? <><WebSkeleton width="9rem" height="1.75rem" /><span className="sr-only">{t('wallet.loading_balance')}</span></>
                  : formatTRC(balance.data.available)}
              </dd>
            </dl>
            {!open && <Button look="primary" onClick={() => setOpen(true)}>{t('corporate_recharge_btn')}</Button>}
          </div>
        )}
        {!!balance.data?.held && !balance.failed && <p className={styles.groupNote}>{t('corporate_balance_held', { amount: formatTRC(balance.data.held) })}</p>}
        {balance.stale && <p role="status" className={styles.groupNote}>{t('rider:home.balance_last_known')}</p>}
        {recharged && <FormMessage tone="success">{t('corporate_recharge_success')}</FormMessage>}
        {open && (
          <form noValidate className={styles.after} onSubmit={(e) => { e.preventDefault(); void pay(); }}>
            <Fields>
              <p className={styles.text}>{t('wallet.recharge_cuba_notice')}</p>
              <TextField
                id={`recharge-${accountId}`}
                label={t('recharge.amount')}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                readOnly={sending}
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setError(null); }}
                hint={t('account.company_recharge_hint')}
                error={error?.field === 'amount' ? error.text : null}
              />
              <FormField
                id={`recharge-country-${accountId}`}
                label={t('common:wallet.card_country')}
                hint={t('common:wallet.card_country_hint')}
                error={error?.field === 'country' && (!card.country || card.changed) ? error.text : null}
              >
                {(control) => (
                  <CardCountrySelect
                    {...control}
                    disabled={sending}
                    value={card.country}
                    onChange={(code) => { card.choose(code); setError(null); }}
                    className={`input-base ${styles.input}`}
                  />
                )}
              </FormField>
              {error && !error.field && <FormMessage tone="error">{error.text}</FormMessage>}
              <FormButton id={`pay-${accountId}`} type="submit" disabled={!canPay || waiting} missing={waiting ? t('account.company_pay_other') : null} busy={sending}>{t('account.company_pay')}</FormButton>
              {/* What is on its way to the server cannot be called back. */}
              <Button wide disabled={sending} onClick={() => { setOpen(false); setError(null); }}>{t('corporate_cancel')}</Button>
            </Fields>
          </form>
        )}
      </Card>
    </div>
  );
}

function PolicyGroup({ account, isAdmin, onSaved }: { account: CompanyWithRole; isAdmin: boolean; onSaved: (policies: Policies) => void }) {
  const { t, i18n } = useTranslation('web');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const kinds = corporateAllowedKinds(account.allowed_service_types);
  const left = Math.max(0, account.monthly_budget_trc - account.current_month_spent);
  const pesos = (trc: number) => Math.round(trc).toLocaleString('es-CU');
  return (
    <Group
      title={t('account.company_policies')}
      action={isAdmin && !editing && <Button small aria-label={t('corporate_edit_policies_btn')} onClick={() => { setEditing(true); setSaved(false); }}>{t('common:edit')}</Button>}
    >
      {editing ? (
        <PolicyForm account={account} onCancel={() => setEditing(false)} onSaved={(policies) => { onSaved(policies); setEditing(false); setSaved(true); }} />
      ) : (
        <List>
          {/* What the company has to spend is for who manages it (TG-444); the rest is what somebody needs to know to ride. */}
          {isAdmin && (
            <Row
              title={t('corporate_budget')}
              detail={account.monthly_budget_trc > 0
                ? `${pesos(left)} / ${pesos(account.monthly_budget_trc)} ${t('corporate_remaining')}`
                : t('account.company_no_limit')}
              meter={account.monthly_budget_trc > 0 ? left / account.monthly_budget_trc : undefined}
            />
          )}
          <Row title={t('corporate_per_ride')} detail={account.per_ride_cap_trc > 0 ? formatTRC(account.per_ride_cap_trc) : t('account.company_no_limit')} />
          <Row title={t('corporate_services')} detail={kinds.length > 0 ? kinds.map((kind) => t(`corporate.service_${kind}`)).join(', ') : t('account.company_all_services')} />
          <Row
            title={t('corporate_hours')}
            detail={account.allowed_hours_start && account.allowed_hours_end
              ? `${formatProfileHour(account.allowed_hours_start, i18n.language)} – ${formatProfileHour(account.allowed_hours_end, i18n.language)}`
              : t('account.company_any_time')}
          />
        </List>
      )}
      {saved && <FormMessage tone="success">{t('corporate_saved')}</FormMessage>}
    </Group>
  );
}

function PolicyForm({ account, onCancel, onSaved }: { account: CompanyWithRole; onCancel: () => void; onSaved: (policies: Policies) => void }) {
  const { t } = useTranslation('web');
  const [budget, setBudget] = useState(String(account.monthly_budget_trc));
  const [cap, setCap] = useState(String(account.per_ride_cap_trc));
  const [kinds, setKinds] = useState<string[]>(corporateAllowedKinds(account.allowed_service_types));
  const [from, setFrom] = useState(account.allowed_hours_start?.slice(0, 5) ?? '');
  const [to, setTo] = useState(account.allowed_hours_end?.slice(0, 5) ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Empty is 0, no limit. The server takes whole TriciCoin only.
  const whole = (value: string) => (/^\d*$/.test(value.trim()) ? Number(value) : null);
  const budgetTrc = whole(budget);
  const capTrc = whole(cap);
  const hoursOdd = !from !== !to;
  const wrong = budgetTrc === null || capTrc === null || hoursOdd;

  const save = async () => {
    if (saving || budgetTrc === null || capTrc === null || hoursOdd) return;
    const policies: Policies = {
      monthly_budget_trc: budgetTrc,
      per_ride_cap_trc: capTrc,
      allowed_service_types: kinds,
      allowed_hours_start: from || null,
      allowed_hours_end: to || null,
    };
    setSaving(true);
    setError(null);
    try {
      await corporateService.updateAccount(account.id, policies);
      onSaved(policies);
    } catch (err) {
      console.error('Company rules not saved:', err);
      // updateAccount says why when it can (a limit that did not save, not an admin).
      setError(err instanceof AppError ? err.message : t('account.save_error'));
      setSaving(false);
    }
  };

  return (
    <Card padded>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Fields>
          <TextField
            id={`budget-${account.id}`}
            label={t('corporate_monthly_budget')}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            readOnly={saving}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            hint={t('corporate_budget_hint')}
            error={budgetTrc === null ? t('account.company_whole_limits') : null}
          />
          <TextField
            id={`cap-${account.id}`}
            label={t('corporate_ride_cap')}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            readOnly={saving}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            hint={t('corporate_ride_cap_hint')}
            error={capTrc === null ? t('account.company_whole_limits') : null}
          />
          <div>
            <ManyChoices
              label={t('corporate_allowed_services')}
              options={CORPORATE_RIDE_KINDS.map((kind) => ({ value: kind as string, label: t(`corporate.service_${kind}`) }))}
              values={kinds}
              onChange={setKinds}
              disabled={saving}
            />
            <p className={styles.groupNote}>{t('corporate_services_hint')}</p>
          </div>
          <div role="group" aria-label={t('corporate_allowed_hours')}>
            <p className={styles.choicesLabel}>{t('corporate_allowed_hours')}</p>
            <FieldPair>
              <TextField id={`from-${account.id}`} label={t('corporate_hours_from')} type="time" readOnly={saving} value={from} onChange={(e) => setFrom(e.target.value)} />
              <TextField id={`to-${account.id}`} label={t('corporate_hours_to')} type="time" readOnly={saving} value={to} onChange={(e) => setTo(e.target.value)} />
            </FieldPair>
            <p className={styles.groupNote}>{t('corporate_hours_hint')}</p>
          </div>
          {error && <FormMessage tone="error">{error}</FormMessage>}
          <FormButton id={`rules-${account.id}`} type="submit" disabled={wrong} missing={hoursOdd ? t('account.company_hours_both') : null} busy={saving}>
            {t(saving ? 'corporate_saving' : 'corporate_save')}
          </FormButton>
          {/* What is on its way to the server cannot be called back. */}
          <Button wide disabled={saving} onClick={onCancel}>{t('corporate_cancel')}</Button>
        </Fields>
      </form>
    </Card>
  );
}

function Employees({ account, userId, isAdmin, pilot, pilotUnread }: {
  account: CompanyWithRole;
  userId: string;
  isAdmin: boolean;
  /** While nobody knows, there is no button. */
  pilot: boolean | undefined;
  /** It cannot be known: the ordinary button. The server refuses it to a business of the pilot (00840). */
  pilotUnread: boolean;
}) {
  const { t } = useTranslation('web');
  const { confirm, dialog } = useConfirmDialog();
  const people = useRead(account.id, (id) => corporateService.readEmployees(id, PEOPLE, account.role));
  const bookers = useBookers(pilot ? account.id : null);
  const [more, setMore] = useState<'idle' | 'busy' | 'failed'>('idle');
  /** How many people were added or removed here: a list asked before one of them is old when it arrives. */
  const changes = useRef(0);
  /** Who was added here. The server lists somebody who comes back by the day they first came, maybe far down. */
  const added = useRef(new Set<string>());
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Who is on the page when the answer of "Ver más" arrives, not when it was asked. */
  const shownNow = useRef<CorporateEmployeeWithUser[]>([]);
  shownNow.current = people.data?.rows ?? [];
  const moreButton = useRef<HTMLButtonElement>(null);
  // "Ver más" leaves the page with the last people, and with the focus of who pressed it: this row takes it.
  const [landOn, setLandOn] = useState<string | null>(null);
  const landing = useRef<HTMLLIElement>(null);
  useEffect(() => { landing.current?.focus(); }, [landOn]);

  /** Takes a person out of the list, puts them on top, or both: whoever was there counts once. */
  const change = (person: CorporateEmployeeWithUser, top: CorporateEmployeeWithUser[]) => {
    changes.current += 1;
    people.change((now) => {
      const others = now.rows.filter((e) => e.id !== person.id);
      return { rows: [...top, ...others], total: now.total + top.length - (now.rows.length - others.length) };
    });
  };

  const showMore = async (shown: number) => {
    setMore('busy');
    try {
      let asked: number;
      let list: Awaited<ReturnType<typeof corporateService.readEmployees>>;
      do {
        asked = changes.current;
        list = await corporateService.readEmployees(account.id, shown + PEOPLE, account.role);
      } while (asked !== changes.current);
      const listed = new Set(list.rows.map((e) => e.id));
      const before = shownNow.current;
      // Who was added stays on top until the list reaches them; the whole list needs nobody from here.
      const rows = [...before.filter((e) => listed.size < list.total && added.current.has(e.id) && !listed.has(e.id)), ...list.rows];
      people.change(() => ({ ...list, rows }));
      if (rows.length >= list.total && document.activeElement === moreButton.current) {
        const known = new Set(before.map((e) => e.id));
        setLandOn((rows.find((e) => !known.has(e.id)) ?? rows.at(-1))?.id ?? null);
      }
      setMore('idle');
    } catch (err) {
      console.error('More employees not read:', err);
      setMore('failed');
    }
  };

  const remove = async (person: CorporateEmployeeWithUser, name: string) => {
    if (removing) return;
    setError(null);
    setRemoving(person.id);
    try {
      // What happens to their rides comes before the answer (TG-492). Null: the server has no rule for them yet.
      let rides = await corporateService.getOpenRides(account.id, person.user_id);
      for (let changed = false; ; changed = true) {
        const ok = await confirm({
          title: t('corporate_remove_employee_confirm'),
          message: [name, ...(changed ? [t('common:company_rides.changed')] : []), ...(rides ? removedPersonRidesText(t, rides) : [])].join('\n\n'),
          confirmLabel: t('account.company_remove_confirm'),
          destructive: true,
        });
        if (!ok) return;
        try {
          await corporateService.removeEmployee(account.id, person.user_id, rides);
          break;
        } catch (err) {
          // A driver took one meanwhile: the person decides again, with the numbers of now.
          if (!(err instanceof AppError && err.code === CORPORATE_RIDES_CHANGED)) throw err;
          rides = err.details as unknown as CompanyOpenRides;
        }
      }
      change(person, []);
      // Their permission went with them (00843).
      void bookers.reload();
    } catch (err) {
      console.error('Employee not removed:', err);
      setError(err instanceof AppError ? err.message : t('corporate_employee_remove_error'));
    } finally {
      setRemoving(null);
    }
  };

  // An employee reads only their own row (RLS): a count of it would say that nobody else works there.
  const refused = people.data?.rows.find((person) => person.user_id === bookers.refused);
  const title = isAdmin && people.data ? t('account.company_employees_count', { total: people.data.total }) : t('corporate_employees_section');
  return (
    <>
      <Group title={title}>
        {dialog}
        {people.failed ? (
          <WebErrorState compact title={t('account.company_employees_error')} onRetry={people.reload} retrying={people.busy} />
        ) : !people.data ? (
          <WebSkeletonRows count={2} />
        ) : people.data.total === 0 ? (
          <CardMessage>{t('corporate_no_employees')}</CardMessage>
        ) : people.data.rows.length > 0 && (
          <List>
            {people.data.rows.map((person) => {
              const phone = formatPhoneForDisplay(person.users?.phone);
              const name = person.users?.full_name || phone || t('corporate_role_employee');
              const isBoss = person.role === 'admin';
              // Who created the company pays with their wallet: nobody removes them (00675).
              const canRemove = isAdmin && person.user_id !== userId && person.user_id !== account.created_by;
              return (
                <Row
                  key={person.id}
                  ref={person.id === landOn ? landing : undefined}
                  icon="person"
                  title={name}
                  detail={phone && phone !== name ? phone : undefined}
                  state={(isBoss || bookers.list) && (
                    <>
                      {isBoss && <Badge tone="orange">{t('corporate_role_admin')}</Badge>}
                      {bookers.list && (
                        <CheckField
                          id={`can-book-${person.id}`}
                          label={t('business_people.can_book')}
                          name={t('business_people.can_book_label', { name })}
                          checked={bookers.list.includes(person.user_id)}
                          onChange={(allowed) => { void bookers.allow(person.user_id, allowed); }}
                        />
                      )}
                    </>
                  )}
                  end={canRemove && (
                    <IconButton icon="trash" label={t('account.company_remove', { name })} busy={removing === person.id} onClick={() => { void remove(person, name); }} />
                  )}
                />
              );
            })}
          </List>
        )}
        {people.data && people.data.rows.length < people.data.total && (
          <>
            {more === 'failed' && <FormMessage tone="error">{t('account.company_employees_more_error')}</FormMessage>}
            <div className={styles.after}>
              <Button ref={moreButton} wide busy={more === 'busy'} onClick={() => { void showMore(people.data!.rows.length); }}>{t('account.company_employees_more')}</Button>
            </div>
          </>
        )}
        {error && <FormMessage tone="error">{error}</FormMessage>}
        {refused && <FormMessage tone="error">{t('business_people.can_book_error', { name: refused.users?.full_name || formatPhoneForDisplay(refused.users?.phone) || t('corporate_role_employee') })}</FormMessage>}
        {bookers.failed && <WebErrorState compact title={t('business_people.can_book_load_error')} onRetry={bookers.reload} retrying={bookers.busy} />}
        {people.data && bookers.list?.length === 0 && <p className={styles.groupNote}>{t('business_people.can_book_none')}</p>}
        {isAdmin && people.data && (pilot === false || pilotUnread) && (
          <div className={styles.after}>
            {adding
              ? <AddEmployee accountId={account.id} userId={userId} onCancel={() => setAdding(false)} onAdded={(person) => {
                setAdding(false);
                added.current.add(person.id);
                change(person, [person]);
              }} />
              : <Button wide onClick={() => setAdding(true)}><Icon name="plus" size={18} />{t('corporate_add_employee')}</Button>}
          </div>
        )}
      </Group>
      {pilot && <CompanyInvitations account={account} onJoined={() => { changes.current += 1; void people.reload(); void bookers.reload(); }} />}
    </>
  );
}

function AddEmployee({ accountId, userId, onCancel, onAdded }: { accountId: string; userId: string; onCancel: () => void; onAdded: (person: CorporateEmployeeWithUser) => void }) {
  const { t } = useTranslation('web');
  return (
    <PersonForm
      id={`employee-${accountId}`}
      phoneLabel={t('corporate_employee_phone')}
      submit={t('corporate_add_employee')}
      submitting={t('corporate_adding')}
      onCancel={onCancel}
      send={async (phone, role) => onAdded(await corporateService.addEmployee(accountId, phone, role, userId))}
      errorOf={(err) => {
        console.error('Employee not added:', err);
        const reason = err instanceof Error ? err.message : '';
        return reason === 'USER_NOT_FOUND'
          ? { field: true, text: t('corporate_employee_not_found') }
          : reason === 'EMPLOYEE_ALREADY_EXISTS'
            ? { field: true, text: t('corporate_employee_exists') }
            : { field: false, text: err instanceof AppError ? err.message : t('account.save_error') };
      }}
    />
  );
}

/** The months of the company in Cuba, newest first, as "2026-12": every one can be billed. */
function monthsSince(created: string): string[] {
  const monthOf = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: cubaTimeZone(date), year: 'numeric', month: '2-digit' }).format(date);
  const last = monthOf(new Date());
  const start = Date.parse(created);
  const first = Number.isNaN(start) ? last : monthOf(new Date(start));
  const months = [last];
  for (let month = last; month > first;) {
    const [y, m] = month.split('-').map(Number);
    month = new Date(Date.UTC(y!, m! - 2, 1)).toISOString().slice(0, 7);
    months.push(month);
  }
  return months;
}

function Month({ accountId, userId, since }: { accountId: string; userId: string; since: string }) {
  const { t, i18n } = useTranslation('web');
  const [months] = useState(() => monthsSince(since));
  const [month, setMonth] = useState(months[0]!);
  const report = useRead(`${accountId} ${month}`, () => {
    const [y, m] = month.split('-').map(Number);
    return corporateService.getEmployeeReport(accountId, y, m);
  });
  const [invoice, setInvoice] = useState<'idle' | 'busy' | 'failed'>('idle');
  const sending = useRef(false);

  const download = async () => {
    if (sending.current) return;
    sending.current = true;
    setInvoice('busy');
    try {
      await downloadInvoice(accountId, month, userId);
      setInvoice('idle');
    } catch (err) {
      console.error('Invoice not made:', err);
      setInvoice('failed');
    } finally {
      sending.current = false;
    }
  };

  const rows = report.data;
  return (
    <Group title={t('account.company_month')}>
      <div className={styles.stack}>
        <Fields>
          {/* The invoice being made, and its error, are of the month on the page. */}
          <SelectField id={`month-${accountId}`} label={t('account.company_month_label')} value={month} disabled={invoice === 'busy'} onChange={(e) => { setMonth(e.target.value); setInvoice('idle'); }}>
            {months.map((key) => (
              <option key={key} value={key}>{new Intl.DateTimeFormat(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01`))}</option>
            ))}
          </SelectField>
        </Fields>
        {report.failed ? (
          <WebErrorState compact title={t('account.company_month_error')} onRetry={report.reload} retrying={report.busy} />
        ) : !rows ? (
          <WebSkeletonRows count={2} />
        ) : rows.length === 0 ? (
          <CardMessage>{t('corporate_no_reports')}</CardMessage>
        ) : (
          <>
            <Figures>
              {[
                { label: t('corporate_report_rides'), value: String(rows.reduce((sum, r) => sum + r.total_rides, 0)) },
                { label: t('corporate_billing_total_spent'), value: formatTRC(rows.reduce((sum, r) => sum + r.total_spent_trc, 0)) },
              ]}
            </Figures>
            <List label={t('corporate_employee_reports')}>
              {rows.map((r) => (
                <Row
                  key={r.user_id}
                  icon="person"
                  title={r.name}
                  detail={
                    <>
                      {r.phone && <span className={styles.line}>{formatPhoneForDisplay(r.phone)}</span>}
                      <span className={`${styles.line} ${styles.strong}`}>{formatTRC(r.total_spent_trc)}</span>
                      {r.total_rides === 1 ? t('account.company_rides_one') : t('account.company_rides_avg', { rides: r.total_rides, average: formatTRC(r.avg_fare_trc) })}
                    </>
                  }
                />
              ))}
            </List>
            <Button wide busy={invoice === 'busy'} onClick={() => { void download(); }}>
              <Icon name="document" size={18} />{t(invoice === 'busy' ? 'corporate_generating_invoice' : 'account.company_invoice')}
            </Button>
            {invoice === 'failed' && <FormMessage tone="error">{t('corporate_invoice_error')}</FormMessage>}
          </>
        )}
      </div>
    </Group>
  );
}

function RecentRides({ accountId }: { accountId: string }) {
  const { t, i18n } = useTranslation('web');
  const rides = useRead(accountId, (id) => corporateService.getCorporateRides(id, 0, 10));
  return (
    <Group title={t('corporate_billing_recent_rides')}>
      {rides.failed ? (
        <WebErrorState compact title={t('account.company_rides_error')} onRetry={rides.reload} retrying={rides.busy} />
      ) : !rides.data ? (
        <WebSkeletonRows count={2} />
      ) : rides.data.length === 0 ? (
        <CardMessage>{t('account.company_no_rides')}</CardMessage>
      ) : (
        <List>
          {rides.data.map((ride) => (
            <Row
              key={ride.id}
              title={formatProfileDate(ride.created_at, i18n.language, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              end={<span className={styles.rowTitle}>{formatTRC(ride.fare_trc)}</span>}
            />
          ))}
        </List>
      )}
    </Group>
  );
}
