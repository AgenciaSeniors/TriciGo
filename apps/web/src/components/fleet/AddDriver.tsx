'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fleetService, newCorporateRequestId } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { DriverFleet, FleetMember } from '@tricigo/types';
import {
  emptyFleetMemberForm,
  fleetMemberErrorTexts,
  parseFleetMemberForm,
  type FleetMemberFormErrors,
} from '@tricigo/utils/fleet/fleetMemberForm';
import { FieldError, FormButton, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Fields } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { DriverFields } from './DriverFields';
import { fleetFailure } from './failures';
import { LicensePicker } from './LicensePicker';
import { readLicensePhoto, type LicensePhoto } from './licensePhoto';

const ID = 'fleet-new-driver';

/**
 * Invites a driver to a fleet that was already sent. The photo of the licence
 * is optional and goes after the driver is saved: if it fails the driver stays
 * in the list and the photo is sent again from there, never the driver. The
 * form is one invitation: sent again, also with corrections, it is the same
 * driver for the server, whatever happened to the answer before. That ends when
 * the list shows that it had arrived: what is written next would take the place
 * of a driver the person is looking at.
 */
export function AddDriver({ fleet, members, onCancel, onFailed, onAdded }: {
  fleet: DriverFleet;
  members: FleetMember[];
  onCancel: () => void;
  /** It is not known to be saved: with the answer lost it can be in the list already. */
  onFailed: () => void;
  /** `licenseFailure` is what to say of a licence that was not saved. */
  onAdded: (outcome: { licenseFailure: string | null }) => void;
}) {
  const { t } = useTranslation('web');
  const [form, setForm] = useState(emptyFleetMemberForm);
  const [errors, setErrors] = useState<FleetMemberFormErrors>({});
  const [license, setLicense] = useState<{ name: string; photo: LicensePhoto } | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [invitationId, setInvitationId] = useState(newCorporateRequestId);
  /** What the last try said. */
  const [sent, setSent] = useState<typeof form | null>(null);
  const oneAtATime = useOneAtATime();
  const licenseBox = useRef<HTMLDivElement>(null);

  const missing = !form.name.trim() ? t('fleet.add_driver_name_required') : !form.phone.trim() ? t('fleet.add_driver_phone_required') : null;

  const arrived = !saving && members.some((m) => m.id === invitationId);
  useEffect(() => {
    if (!arrived) return;
    if (form === sent) onAdded({ licenseFailure: license && t('fleet.add_driver_license_failed') });
    else setInvitationId(newCorporateRequestId());
  }, [arrived, form, sent, license, onAdded, t]);

  const pick = async (file: File) => {
    setReading(true);
    const photo = await readLicensePhoto(file);
    setReading(false);
    setUnreadable(!photo);
    // The one before goes too: whoever picked another does not want that one sent.
    setLicense(photo && { name: file.name, photo });
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (missing || reading) return;
    const parsed = parseFleetMemberForm(form);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      document.getElementById(`${ID}-${parsed.errors.name ? 'name' : 'phone'}`)?.focus();
      return;
    }
    void oneAtATime(async () => {
      setErrors({});
      setFailure(null);
      setSaving(true);
      setSent(form);
      let saved: { id: string };
      try {
        saved = await fleetService.addMember(fleet.id, parsed.member, invitationId);
      } catch (err) {
        console.error('Driver not added to the fleet:', err);
        setFailure(t(fleetFailure(err, 'fleet.add_driver_failed').textKey));
        setSaving(false);
        onFailed();
        return;
      }
      let licenseFailure: string | null = null;
      if (license) {
        try {
          await fleetService.uploadMemberLicense({ fleet: { id: fleet.id }, fleet_member_id: saved.id, corporate_account_id: fleet.corporate_account_id, ...license.photo });
        } catch (err) {
          console.error('Licence not uploaded:', err);
          licenseFailure = t(fleetFailure(err, 'fleet.add_driver_license_failed').textKey);
        }
      }
      onAdded({ licenseFailure });
    });
  };

  const texts = fleetMemberErrorTexts(errors, t);
  return (
    <Card padded>
      <form noValidate onSubmit={add} aria-label={t('fleet.add_driver')}>
        <Fields>
          <p className={styles.text}>{t('fleet.add_driver_intro')}</p>
          <DriverFields
            id={ID}
            value={form}
            errors={texts}
            readOnly={saving}
            autoFocus
            onChange={(field, text) => {
              setForm((now) => ({ ...now, [field]: text }));
              setErrors((now) => ({ ...now, [field]: undefined }));
              setFailure(null);
            }}
          />
          <div ref={licenseBox} tabIndex={-1} className={styles.focusBox}>
            <p className={styles.choicesLabel}>{t('fleet.add_driver_license_photo')}</p>
            <LicensePicker
              wide
              label={license ? t('fleet.add_driver_license_change', { name: license.name }) : t('fleet.add_driver_license_attach')}
              busy={reading}
              disabled={saving}
              onPick={(file) => { void pick(file); }}
            />
            {license && (
              <div className={styles.after}>
                <Button
                  small
                  disabled={saving || reading}
                  aria-label={t('fleet_page.remove_photo')}
                  onClick={() => {
                    setLicense(null);
                    // The button leaves with the photo.
                    licenseBox.current?.focus();
                  }}
                >
                  {t('fleet.action.remove')}
                </Button>
              </div>
            )}
            {unreadable && <FieldError>{t('account.photo_unreadable')}</FieldError>}
          </div>
          {failure && <FormMessage tone="error">{failure}</FormMessage>}
          <FormButton id={`${ID}-add`} type="submit" disabled={missing !== null} busy={saving} missing={missing}>{t('fleet.add_driver')}</FormButton>
          {/* What is on its way to the server cannot be called back. */}
          <Button wide disabled={saving} onClick={onCancel}>{t('common:cancel')}</Button>
        </Fields>
      </form>
    </Card>
  );
}
