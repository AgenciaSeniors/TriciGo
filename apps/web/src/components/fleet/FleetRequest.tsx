'use client';

// The request of a fleet (TG-18), with the fields, the checks and the two
// requests of the app's form (packages/ui/src/fleet/FleetRequestForm.tsx).

import { useRef, useState, type FormEvent } from 'react';
import { buildFleetRequest, createFleetRequestSubmission, webLocks } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { FleetMemberInput, FleetWithMembers } from '@tricigo/types';
import type { FleetEditFormValues } from '@tricigo/utils/fleet/fleetEditForm';
import { emptyFleetMemberForm, type FleetMemberFormValues } from '@tricigo/utils/fleet/fleetMemberForm';
import {
  fleetOwnerContactPhone,
  fleetOwnerPhoneIsAsked,
  fleetRequestCanSubmit,
  fleetRequestErrorTexts,
  noFleetRequestErrors,
  validateFleetRequestForm,
  type FleetRequestFormErrors,
} from '@tricigo/utils/fleet/fleetRequestForm';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormButton, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Fields, TextField } from '@/components/ui/Field';
import { Card, Group } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { notSentKey, requestStore } from '@/lib/corporateRequests';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { stillSignedIn } from '@/lib/useSession';
import { DriverFields } from './DriverFields';
import { fleetFailure } from './failures';
import { FleetFields } from './FleetFields';

const MAX_DRIVERS = 30;
const ID = 'fleet-request';

const EMPTY_FLEET: FleetEditFormValues = { name: '', city: '', vehicleTypes: [], vehicleCount: '', zones: '', hoursStart: '', hoursEnd: '', ridesPerDay: '' };
const EMPTY_CONTACT = { phone: '', taxId: '', responsible: '', email: '' };

interface Driver { key: number; value: FleetMemberFormValues }

const asMember = ({ value }: Driver): FleetMemberInput => ({
  driver_name: value.name,
  driver_phone: value.phone,
  driver_email: value.email,
  driver_license_number: value.license,
  driver_id_number: value.idNumber,
});

/**
 * A request being written is the person's: it stays, with all that was typed,
 * until the server has it or they discard it. It is saved whole or not at all
 * (`submission`), so after a try that failed it can be corrected and sent again.
 */
export function FleetRequest({ userId, ownerPhone, owned, started, onStart, onSent, onFailed, onDiscard }: {
  userId: string;
  /** The phone of the account. Empty, the form asks for one and saves that as the contact. */
  ownerPhone: string;
  /** The fleet the account has now, if any. */
  owned: FleetWithMembers | null;
  /** Something was typed here: the page keeps this form, whatever it reads. */
  started: boolean;
  onStart: () => void;
  onSent: (companyId: string) => void;
  /** The answer can have been lost after the server saved it, or another tab sent one. */
  onFailed: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation('web');
  const { confirm, dialog } = useConfirmDialog();
  const [fleet, setFleet] = useState(EMPTY_FLEET);
  const [contact, setContact] = useState(EMPTY_CONTACT);
  const [drivers, setDrivers] = useState<Driver[]>([{ key: 0, value: emptyFleetMemberForm }]);
  const nextKey = useRef(1);
  const [errors, setErrors] = useState<FleetRequestFormErrors>(noFleetRequestErrors);
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // From the first try on, the server is who knows whether a fleet of the account is this request.
  const [tried, setTried] = useState(false);
  const oneAtATime = useOneAtATime();
  // Every try is the same request for the server, also one whose answer was lost,
  // one made after a reload and one made in another tab: this page never forgets
  // the id, and once TriciGo rejected the request the next one gets another.
  const [submission] = useState(() => createFleetRequestSubmission(requestStore, webLocks()));
  const driversBox = useRef<HTMLDivElement>(null);

  const asksPhone = fleetOwnerPhoneIsAsked(ownerPhone);
  const members = drivers.map(asMember);
  // Another tab or the app sent one meanwhile: this would be a second fleet.
  const other = !tried && owned ? owned.fleet.name : null;
  const filled = fleetRequestCanSubmit({ fleetName: fleet.name, city: fleet.city, vehicleTypes: fleet.vehicleTypes, members, submitting: false });
  const canSend = filled && !other;
  const missing = other ? t('fleet_page.already_owns', { name: other }) : filled ? null
    : !fleet.name.trim() ? t('fleet.edit_name_required')
      : !fleet.city.trim() ? t('fleet.edit_city_required')
        : fleet.vehicleTypes.length === 0 ? t('fleet.edit_vehicle_types_required')
          : t('fleet.add_driver_name_required');

  // Typing in a field takes its error away.
  const changeFleet = (part: Partial<FleetEditFormValues>) => {
    onStart();
    setFleet((now) => ({ ...now, ...part }));
    setErrors((now) => ({ ...now, ...('hoursStart' in part && { hoursStart: undefined }), ...('hoursEnd' in part && { hoursEnd: undefined }) }));
    setFailure(null);
  };
  const changeContact = (part: Partial<typeof EMPTY_CONTACT>) => {
    onStart();
    setContact((now) => ({ ...now, ...part }));
    setErrors((now) => ({ ...now, ...('phone' in part && { ownerPhone: undefined }), ...('email' in part && { responsibleEmail: undefined }) }));
    setFailure(null);
  };
  const changeDriver = (index: number, field: keyof FleetMemberFormValues, text: string) => {
    onStart();
    setDrivers((now) => now.map((driver, i) => (i === index ? { ...driver, value: { ...driver.value, [field]: text } } : driver)));
    setErrors((now) => ({ ...now, members: now.members.map((row, i) => (i === index ? { ...row, [field]: undefined } : row)) }));
    setFailure(null);
  };
  const addDriver = () => {
    onStart();
    setDrivers((now) => [...now, { key: nextKey.current++, value: emptyFleetMemberForm }]);
  };
  const removeDriver = (index: number) => {
    setDrivers((now) => now.filter((_, i) => i !== index));
    // The errors of the drivers below move up with them.
    setErrors((now) => ({ ...now, members: now.members.filter((_, i) => i !== index) }));
    // The button that was pressed leaves with its driver.
    driversBox.current?.focus();
  };

  const showErrors = (found: FleetRequestFormErrors) => {
    setErrors(found);
    setFailure(t('fleet.add_driver_fix_fields'));
    const wrong = [
      found.ownerPhone && `${ID}-phone`,
      found.responsibleEmail && `${ID}-email`,
      found.hoursStart && `${ID}-start`,
      found.hoursEnd && `${ID}-end`,
      ...found.members.map((row, i) => {
        const field = (['name', 'phone', 'email'] as const).find((name) => row[name]);
        return field && `${driverId(drivers[i]!)}-${field}`;
      }),
    ].find(Boolean);
    if (wrong) document.getElementById(wrong)?.focus();
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!canSend) return;
    const found = validateFleetRequestForm({
      ownerPhone: asksPhone ? contact.phone : undefined,
      responsibleEmail: contact.email,
      hoursStart: fleet.hoursStart,
      hoursEnd: fleet.hoursEnd,
      members,
    });
    if (found) {
      showErrors(found);
      return;
    }
    void oneAtATime(async () => {
      setErrors(noFleetRequestErrors);
      setFailure(null);
      setSending(true);
      setTried(true);
      try {
        // Another account can have signed in, in another tab, since the form was filled.
        await stillSignedIn(userId);
        const request = buildFleetRequest({
          ownerUserId: userId,
          ownerPhone: fleetOwnerContactPhone(ownerPhone, contact.phone),
          fleetName: fleet.name,
          taxId: contact.taxId,
          city: fleet.city,
          responsibleName: contact.responsible,
          responsibleEmail: contact.email,
          vehicleTypes: fleet.vehicleTypes,
          vehicleCount: fleet.vehicleCount,
          zones: fleet.zones,
          hoursStart: fleet.hoursStart,
          hoursEnd: fleet.hoursEnd,
          ridesPerDay: fleet.ridesPerDay,
          members: members.filter((m) => m.driver_name.trim() && m.driver_phone.trim()),
        });
        onSent(await submission.submit(request.account, request.fleet));
      } catch (err) {
        console.error('Fleet request not sent:', err);
        const { kind, textKey } = fleetFailure(err);
        // It is not this one, or not as it is written here.
        if (kind === 'already_sent') setTried(false);
        setFailure(t(notSentKey(err) ?? textKey));
        onFailed();
      } finally {
        setSending(false);
      }
    });
  };

  const discard = async () => {
    const sure = await confirm({ title: t('fleet_page.discard_title'), message: t('fleet_page.discard_body'), confirmLabel: t('common:offline_banner.discard'), destructive: true });
    if (sure) onDiscard();
  };

  const texts = fleetRequestErrorTexts(errors, t);
  return (
    <form noValidate onSubmit={send}>
      {dialog}
      <div className={styles.pageNotice}><p className={styles.text}>{t('fleet.request_intro')}</p></div>
      <FleetFields id={ID} value={fleet} errors={{ hoursStart: texts.hoursStart, hoursEnd: texts.hoursEnd }} readOnly={sending} onChange={changeFleet}>
        <TextField id={`${ID}-tax`} label={t('fleet.request_tax_id')} type="text" autoComplete="off" readOnly={sending} value={contact.taxId} onChange={(e) => changeContact({ taxId: e.target.value })} />
        {asksPhone && (
          <TextField id={`${ID}-phone`} label={t('fleet.request_owner_phone')} type="tel" autoComplete="tel" readOnly={sending} placeholder={t('fleet.phone_placeholder')} value={contact.phone} onChange={(e) => changeContact({ phone: e.target.value })} error={texts.ownerPhone} />
        )}
        <TextField id={`${ID}-responsible`} label={t('fleet.request_responsible')} type="text" autoComplete="name" readOnly={sending} value={contact.responsible} onChange={(e) => changeContact({ responsible: e.target.value })} />
        <TextField id={`${ID}-email`} label={t('fleet.request_contact_email')} type="email" autoComplete="email" autoCapitalize="none" readOnly={sending} value={contact.email} onChange={(e) => changeContact({ email: e.target.value })} error={texts.responsibleEmail} />
      </FleetFields>

      <Group title={t('fleet.request_drivers', { total: drivers.length })} note={t('fleet.request_license_hint')}>
        <div ref={driversBox} tabIndex={-1} className={`${styles.stack} ${styles.focusBox}`}>
          {drivers.map((driver, i) => {
            const row = t('fleet.request_driver_row', { row: i + 1 });
            return (
              <Card key={driver.key} padded>
                <div role="group" aria-label={row} className={styles.fields}>
                  <div className={styles.cardHead}>
                    <h3 className={styles.formTitle}>{row}</h3>
                    {drivers.length > 1 && (
                      <Button small disabled={sending} aria-label={`${t('fleet.request_remove_driver')} ${i + 1}`} onClick={() => removeDriver(i)}>{t('fleet.action.remove')}</Button>
                    )}
                  </div>
                  <DriverFields
                    id={driverId(driver)}
                    value={driver.value}
                    errors={texts.members[i]}
                    readOnly={sending}
                    autoFocus={driver.key > 0}
                    onChange={(field, text) => changeDriver(i, field, text)}
                  />
                </div>
              </Card>
            );
          })}
          {drivers.length < MAX_DRIVERS && (
            <Button wide disabled={sending} onClick={addDriver}>
              <Icon name="plus" size={18} />{t('fleet.add_driver')}
            </Button>
          )}
        </div>
      </Group>

      <div className={styles.pageEnd}>
        {failure && <div className={styles.pageNotice}><FormMessage tone="error">{failure}</FormMessage></div>}
        <FormButton id={`${ID}-send`} type="submit" disabled={!canSend} busy={sending} missing={missing}>
          {sending ? t('fleet.request_submitting') : t('fleet.request_submit')}
        </FormButton>
        <p className={styles.groupNote}>{t('fleet.request_limits', { max: MAX_DRIVERS })}</p>
        {started && (
          // What is on its way to the server cannot be called back.
          <div className={styles.after}><Button wide disabled={sending} onClick={() => { void discard(); }}>{t('fleet_page.discard')}</Button></div>
        )}
      </div>
    </form>
  );
}

const driverId = (driver: Driver) => `fleet-driver-${driver.key}`;
