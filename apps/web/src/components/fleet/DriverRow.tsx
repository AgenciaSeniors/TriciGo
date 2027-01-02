'use client';

import { useState } from 'react';
import { fleetService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { FleetInviteSend, FleetMember, FleetWithMembers } from '@tricigo/types';
import { formatPhoneForDisplay } from '@tricigo/utils';
import { fleetMemberActions, type FleetActionFailure, type FleetMemberAction } from '@tricigo/utils/fleet/fleetMemberActions';
import type { ConfirmOptions } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Row } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { fleetFailure } from './failures';
import { LicensePicker } from './LicensePicker';
import { readLicensePhoto } from './licensePhoto';
import { TONES } from './tones';

/** The server answered that the list on the page is old: it is read again before saying so. */
const OLD_LIST: FleetActionFailure[] = ['too_soon', 'reviewed', 'not_removed', 'exists'];

/** What a message says and how: `error` is read out at once. */
export interface Said { tone: 'success' | 'error'; text: string }

/** One driver of the owner's fleet, with what can be done while it is in that state. */
export function DriverRow({ member, uninvited, sends, account, confirm, onLicense, onGone, onReinvited, onSaid, readAgain }: {
  member: FleetMember;
  /** The server has no invitation for them any more: inviting them again failed half way. */
  uninvited: boolean;
  sends: FleetInviteSend[] | null;
  account: FleetWithMembers['account'];
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  onLicense: (path: string) => void;
  onGone: () => void;
  /** With false it failed, and the server can be without them. */
  onReinvited: (saved: boolean) => void;
  /** For what is said after the row left the list: the list says it. */
  onSaid: (said: Said) => void;
  readAgain: () => Promise<unknown>;
}) {
  const { t } = useTranslation('web');
  const [running, setRunning] = useState<FleetMemberAction | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const oneAtATime = useOneAtATime();
  const name = member.driver_name;
  const { label, actions } = fleetMemberActions(member, sends, account.status, new Date());

  const run = (action: FleetMemberAction, work: () => Promise<void>, otherwise?: string) => oneAtATime(async () => {
    setSaid(null);
    setRunning(action);
    try {
      await work();
    } catch (err) {
      console.error('Fleet action failed:', err);
      const { kind, textKey } = fleetFailure(err, otherwise);
      const failed: Said = { tone: 'error', text: t(textKey) };
      if (action === 'reinvite') onReinvited(false);
      // Any other failure can be an answer that was lost after the server did it, and the list is what tells.
      const read = readAgain();
      if (OLD_LIST.includes(kind)) await read;
      if (kind === 'not_removed') onSaid(failed);
      else setSaid(failed);
    } finally {
      setRunning(null);
    }
  });

  const remove = async () => {
    const sure = await confirm({
      title: t('fleet.remove_confirm_title', { name }),
      message: member.status === 'active' ? t('fleet.remove_confirm_body_active', { name }) : t('fleet.remove_confirm_body', { name }),
      confirmLabel: t('fleet.action.remove'),
      destructive: true,
    });
    if (!sure) return;
    await run('remove', async () => {
      await (uninvited ? fleetService.removePerson(member) : fleetService.removeMember(member.id));
      onGone();
      onSaid({ tone: 'success', text: t('fleet.removed_done') });
    });
  };

  const resend = () => run('resend', async () => {
    await fleetService.resendInvite(member.id);
    await readAgain();
    setSaid({ tone: 'success', text: t('fleet.resend_done', { name }) });
  });

  const reinvite = () => run('reinvite', async () => {
    await fleetService.reinviteMember(member);
    // It is a new row of the server: this one is gone.
    await readAgain();
    onReinvited(true);
    onSaid({ tone: 'success', text: t('fleet.reinvite_done', { name }) });
  });

  const upload = (file: File) => run('upload_license', async () => {
    const photo = await readLicensePhoto(file);
    if (!photo) {
      setSaid({ tone: 'error', text: t('account.photo_unreadable') });
      return;
    }
    const { storage_path } = await fleetService.uploadMemberLicense({ fleet_member_id: member.id, corporate_account_id: account.id, ...photo });
    onLicense(storage_path);
    setSaid({ tone: 'success', text: t('fleet.license_done') });
  }, 'fleet.error_license_failed');

  const busy = (action: FleetMemberAction) => ({ busy: running === action, disabled: running !== null && running !== action });
  return (
    <Row
      title={name}
      detail={(
        <>
          <span className={styles.line}>{formatPhoneForDisplay(member.driver_phone)}</span>
          {member.rejected_reason && <span className={`${styles.line} ${styles.strong}`}>{t('fleet.rejected_reason', { reason: member.rejected_reason })}</span>}
          {member.status === 'pending_review' && member.license_doc_path && <span className={styles.line}>{t('fleet.license_attached')}</span>}
        </>
      )}
      state={(
        <>
          <Badge tone={TONES[label.variant]}>{t(label.labelKey)}</Badge>
          {said && (
            <span
              role={said.tone === 'error' ? 'alert' : 'status'}
              className={`${styles.line} ${styles.strong}`}
              style={{ marginTop: 8, paddingLeft: 8, borderLeft: `3px solid var(--${said.tone})`, fontSize: '0.8125rem', lineHeight: 1.45 }}
            >
              {said.text}
            </span>
          )}
        </>
      )}
      end={(
        // One piece: beside the text, or all of it under the text, and in two lines only with very large text.
        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {actions.includes('upload_license') && (
            <LicensePicker small label={t('fleet.action.upload_license')} name={t('fleet.action.upload_license_for', { name })} {...busy('upload_license')} onPick={(file) => { void upload(file); }} />
          )}
          {actions.includes('resend') && (
            <Button small aria-label={t('fleet.action.resend_for', { name })} {...busy('resend')} onClick={() => { void resend(); }}>{t('fleet.action.resend')}</Button>
          )}
          {actions.includes('reinvite') && (
            <Button small aria-label={t('fleet.action.reinvite_for', { name })} {...busy('reinvite')} onClick={() => { void reinvite(); }}>{t('fleet.action.reinvite')}</Button>
          )}
          {actions.includes('remove') && (
            <IconButton icon="trash" label={t('fleet.action.remove_for', { name })} busy={running !== null} onClick={() => { void remove(); }} />
          )}
        </span>
      )}
    />
  );
}
