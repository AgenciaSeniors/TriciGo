'use client';

import { useEffect, useRef, useState } from 'react';
import { recurringRideService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { PaymentMethod, RecurringRide, ServiceTypeSlug } from '@tricigo/types';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormButton, FormMessage } from '@/components/FormField';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Choices, ManyChoices } from '@/components/ui/Choice';
import { Fields, TextField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { readFeatureFlag } from '@/lib/featureFlag';
import { formatProfileDate, formatProfileHour } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { useShownAddress } from '@/lib/useShownAddress';

// Mirrors the mobile CreateRecurringRideSheet: the recurring booking only
// offers the 3 base ride services (no confort/mensajería) and the 2
// payment methods the dispatcher can charge unattended.
const SERVICE_TYPES: { slug: ServiceTypeSlug; labelKey: string }[] = [
  { slug: 'triciclo_basico', labelKey: 'web.recurring_service_triciclo_basico' },
  { slug: 'moto_standard', labelKey: 'web.recurring_service_moto_standard' },
  { slug: 'auto_standard', labelKey: 'web.recurring_service_auto_standard' },
];

const PAYMENT_METHODS: { key: PaymentMethod; labelKey: string }[] = [
  { key: 'tricicoin', labelKey: 'profile.payment_tricicoin' },
  { key: 'cash', labelKey: 'profile.payment_cash' },
];

// ISO days: 1=Mon..7=Sun (same convention as recurring_rides.days_of_week).
const DAYS = [1, 2, 3, 4, 5, 6, 7];
/** The name of an ISO day. 2024-01-01 was a Monday. */
const dayName = (day: number, language: string, weekday: 'long' | 'short') =>
  new Intl.DateTimeFormat(language, { weekday, timeZone: 'UTC' }).format(Date.UTC(2024, 0, day));

interface FormState {
  pickupAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string;
  dropoffLat: number | null;
  dropoffLng: number | null;
  days: number[];
  time: string; // "HH:MM"
  serviceType: ServiceTypeSlug;
  paymentMethod: PaymentMethod;
}

const EMPTY_FORM: FormState = {
  pickupAddress: '', pickupLat: null, pickupLng: null,
  dropoffAddress: '', dropoffLat: null, dropoffLng: null,
  days: [], time: '08:00',
  serviceType: 'triciclo_basico', paymentMethod: 'tricicoin',
};

/** null: the feature is off. */
async function readRides(userId: string): Promise<RecurringRide[] | null> {
  return (await readFeatureFlag('recurring_rides_enabled')) ? recurringRideService.getRecurringRides(userId) : null;
}

export default function RecurringRidesPage() {
  const { userId } = useSessionUserId();
  return <RecurringRides key={userId ?? ''} userId={userId} />;
}

function RecurringRides({ userId }: { userId: string | null }) {
  const { t, i18n } = useTranslation();
  const { shownAddress } = useShownAddress();
  const rides = useRead(userId, readRides);
  /** The rides with a change on its way: two cards can be at it at once. */
  const [acting, setActing] = useState<readonly string[]>([]);
  // Errors on the page, and the delete question, not alert() / confirm() (TG-135).
  const [listError, setListError] = useState(false);
  const { confirm, dialog } = useConfirmDialog();

  // Form: null = closed, 'new' = creating, RecurringRide = editing that ride.
  const [formTarget, setFormTarget] = useState<'new' | RecurringRide | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const editing = formTarget !== null && formTarget !== 'new';
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (formTarget) formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [formTarget]);

  const set = (part: Partial<FormState>) => setForm((prev) => ({ ...prev, ...part }));
  const labelOf = (key: string | undefined, raw: string) => (key ? t(key) : raw);
  const serviceLabel = (slug: string) => labelOf(SERVICE_TYPES.find((s) => s.slug === slug)?.labelKey, slug);
  const paymentLabel = (key: string) => labelOf(PAYMENT_METHODS.find((p) => p.key === key)?.labelKey, key);

  const openForm = (target: 'new' | RecurringRide) => {
    setForm(target === 'new' ? EMPTY_FORM : {
      pickupAddress: target.pickup_address, pickupLat: target.pickup_latitude, pickupLng: target.pickup_longitude,
      dropoffAddress: target.dropoff_address, dropoffLat: target.dropoff_latitude, dropoffLng: target.dropoff_longitude,
      days: [...target.days_of_week].sort(),
      time: target.time_of_day.slice(0, 5),
      serviceType: target.service_type, paymentMethod: target.payment_method,
    });
    setFormError(null);
    setFormTarget(target);
  };

  // What the form still needs, said below the disabled button (TG-135).
  const missing = !editing && form.pickupLat == null
    ? t('web.recurring_missing_pickup')
    : !editing && form.dropoffLat == null
      ? t('web.recurring_missing_dropoff')
      : form.days.length === 0
        ? t('web.recurring_missing_days')
        : !form.time
          ? t('web.recurring_missing_time')
          : null;

  const handleSave = async () => {
    if (!userId || missing || !formTarget) return;
    setSaving(true);
    setFormError(null);
    try {
      if (formTarget === 'new') {
        const created = await recurringRideService.createRecurringRide({
          user_id: userId,
          pickup_latitude: form.pickupLat as number,
          pickup_longitude: form.pickupLng as number,
          pickup_address: form.pickupAddress,
          dropoff_latitude: form.dropoffLat as number,
          dropoff_longitude: form.dropoffLng as number,
          dropoff_address: form.dropoffAddress,
          service_type: form.serviceType,
          payment_method: form.paymentMethod,
          days_of_week: form.days,
          time_of_day: form.time,
        });
        rides.change((now) => now && [created, ...now]);
      } else {
        // The service contract only allows updating schedule/service/payment
        // (same as the mobile EditRecurringRideSheet): addresses are fixed.
        changed(await recurringRideService.updateRecurringRide(formTarget.id, {
          days_of_week: form.days,
          time_of_day: form.time,
          service_type: form.serviceType,
          payment_method: form.paymentMethod,
        }));
      }
      setFormTarget(null);
    } catch (err) {
      setFormError(t((err as { code?: unknown } | null)?.code === 'MAX_RECURRING' ? 'web.recurring_max_reached' : 'web.recurring_save_error'));
      if (formTarget !== 'new') void rides.reload();
    } finally {
      setSaving(false);
    }
  };

  /**
   * Every change shows what the server saved: a list read again that failed kept
   * the old one, and nobody knew. A ride that is not in the list was deleted
   * meanwhile, and stays out.
   */
  const changed = (saved: RecurringRide) =>
    rides.change((now) => now && now.map((ride) => (ride.id === saved.id ? saved : ride)));

  const act = async (ride: RecurringRide, run: () => Promise<RecurringRide | void>) => {
    setActing((now) => [...now, ride.id]);
    setListError(false);
    try {
      const saved = await run();
      if (saved) changed(saved);
      else {
        rides.change((now) => now && now.filter((other) => other.id !== ride.id));
        // Its form has nothing left to save.
        setFormTarget((now) => (now !== 'new' && now?.id === ride.id ? null : now));
      }
    } catch (err) {
      console.error('Recurring ride not changed:', err);
      setListError(true);
      // It may be gone: deleted in the app while this list was open.
      void rides.reload();
    } finally {
      setActing((now) => now.filter((id) => id !== ride.id));
    }
  };

  const handleDelete = async (ride: RecurringRide) => {
    const ok = await confirm({
      title: t('web.recurring_delete_confirm'),
      message: `${shownAddress(ride.pickup_address)} → ${shownAddress(ride.dropoff_address)}`,
      confirmLabel: t('delete'),
      destructive: true,
    });
    if (ok) await act(ride, () => recurringRideService.deleteRecurringRide(ride.id));
  };

  /** Where it goes from and to, each address on its own line. */
  const route = (from: string, to: string) => (
    <dl className={styles.route}>
      <div><dt>{t('web.recurring_pickup')}</dt><dd>{from}</dd></div>
      <div><dt>{t('web.recurring_dropoff')}</dt><dd>{to}</dd></div>
    </dl>
  );

  const list = rides.data;
  return (
    <AccountPage
      title={t('web.recurring_title')}
      // Only with the switch on: next to "Próximamente" it described a feature that does not exist (TG-132).
      lead={list ? t('web.recurring_desc') : undefined}
    >
      {dialog}
      {rides.failed ? (
        <WebErrorState title={t('web.recurring_load_error')} onRetry={rides.reload} retrying={rides.busy} />
      ) : list === undefined ? (
        <WebSkeletonRows count={3} />
      ) : list === null ? (
        <WebEmptyState icon="alarm" title={t('web.recurring_coming_soon')} description={t('web.recurring_coming_soon_desc')} />
      ) : (
        <div className={styles.stack}>
          {listError && <FormMessage tone="error">{t('web.recurring_action_error')}</FormMessage>}
          {list.length === 0 && !formTarget && (
            <WebEmptyState
              icon="repeat"
              title={t('web.recurring_empty')}
              description={t('web.recurring_empty_desc')}
              action={{ label: t('web.recurring_create'), onClick: () => openForm('new') }}
            />
          )}
          {list.map((ride) => {
            const active = ride.status === 'active';
            // While the form saves, too: its answer would close another form opened meanwhile.
            const busy = saving || acting.includes(ride.id);
            return (
              <Card key={ride.id} padded>
                <div className={styles.stack}>
                  <div className={styles.cardHead}>
                    <h2 className={styles.formTitle}>
                      {formatProfileHour(ride.time_of_day, i18n.language)}{' · '}
                      {ride.days_of_week.length === 7
                        ? t('web:account.every_day')
                        : [...ride.days_of_week].sort().map((day) => dayName(day, i18n.language, 'short')).join(', ')}
                    </h2>
                    <Badge tone={active ? 'green' : 'neutral'}>{t(active ? 'web.recurring_status_active' : 'web.recurring_status_paused')}</Badge>
                  </div>
                  {route(shownAddress(ride.pickup_address), shownAddress(ride.dropoff_address))}
                  <p className={styles.text}>
                    {serviceLabel(ride.service_type)}{' · '}{paymentLabel(ride.payment_method)}
                    {active && ride.next_occurrence_at && (
                      <> · {t('web.recurring_next')}: {formatProfileDate(ride.next_occurrence_at, i18n.language, {
                        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                      })}</>
                    )}
                  </p>
                  <div className={styles.buttons}>
                    <Button
                      small
                      busy={busy}
                      onClick={() => { void act(ride, () => (active ? recurringRideService.pauseRecurringRide(ride.id) : recurringRideService.resumeRecurringRide(ride.id))); }}
                    >
                      {t(active ? 'web.recurring_pause' : 'web.recurring_resume')}
                    </Button>
                    <Button small busy={busy} onClick={() => openForm(ride)}>{t('web.recurring_edit')}</Button>
                    <Button small look="danger" busy={busy} onClick={() => { void handleDelete(ride); }}>{t('web.recurring_delete')}</Button>
                  </div>
                </div>
              </Card>
            );
          })}

          {!formTarget && list.length > 0 && (
            <Button wide onClick={() => openForm('new')}><Icon name="plus" size={18} />{t('web.recurring_create_plus')}</Button>
          )}

          {formTarget && (
            <div ref={formRef} className={styles.scrollTarget}>
              <Card padded>
                <Fields>
                  <h2 className={styles.formTitle}>{t(editing ? 'web.recurring_edit_title' : 'web.recurring_new_title')}</h2>
                  {/* The route is fixed once created (the service contract, as in the mobile sheet). */}
                  {editing ? route(shownAddress(form.pickupAddress), shownAddress(form.dropoffAddress)) : (
                    <>
                      <div className={styles.address}>
                        <AddressAutocomplete
                          label={t('web.recurring_pickup')}
                          placeholder={t('web.recurring_pickup_ph')}
                          value={shownAddress(form.pickupAddress)}
                          mapboxToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN || ''}
                          onSelect={(r) => set({ pickupAddress: r.address, pickupLat: r.latitude, pickupLng: r.longitude })}
                          onClear={() => set({ pickupAddress: '', pickupLat: null, pickupLng: null })}
                        />
                      </div>
                      <div className={styles.address}>
                        <AddressAutocomplete
                          label={t('web.recurring_dropoff')}
                          placeholder={t('web.recurring_dropoff_ph')}
                          value={shownAddress(form.dropoffAddress)}
                          mapboxToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN || ''}
                          onSelect={(r) => set({ dropoffAddress: r.address, dropoffLat: r.latitude, dropoffLng: r.longitude })}
                          onClear={() => set({ dropoffAddress: '', dropoffLat: null, dropoffLng: null })}
                        />
                      </div>
                    </>
                  )}
                  <ManyChoices
                    label={t('web.recurring_days')}
                    options={DAYS.map((day) => ({ value: day, label: dayName(day, i18n.language, 'short'), name: dayName(day, i18n.language, 'long') }))}
                    values={form.days}
                    onChange={(days) => set({ days: days.sort() })}
                  />
                  <TextField id="recurring-time" label={t('web.recurring_time')} type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
                  <Choices
                    label={t('web.recurring_service')}
                    options={SERVICE_TYPES.map(({ slug, labelKey }) => ({ value: slug, label: t(labelKey) }))}
                    value={form.serviceType}
                    onChange={(serviceType) => set({ serviceType })}
                  />
                  <Choices
                    label={t('web.recurring_payment')}
                    options={PAYMENT_METHODS.map(({ key, labelKey }) => ({ value: key, label: t(labelKey) }))}
                    value={form.paymentMethod}
                    onChange={(paymentMethod) => set({ paymentMethod })}
                  />
                  <FormButton id="recurring-save" onClick={() => { void handleSave(); }} disabled={missing !== null} busy={saving || (editing && acting.includes(formTarget.id))} missing={missing}>
                    {t(saving ? 'web.recurring_saving' : 'web.recurring_save')}
                  </FormButton>
                  <Button wide busy={saving} onClick={() => setFormTarget(null)}>{t('cancel')}</Button>
                  {formError && <FormMessage tone="error">{formError}</FormMessage>}
                </Fields>
              </Card>
            </div>
          )}
        </div>
      )}
    </AccountPage>
  );
}
