'use client';

// The fleet of its owner (TG-18): its state, its drivers and what can be done
// with them, as in the app (packages/ui/src/fleet/FleetDashboard.tsx).

import { useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import type { FleetInviteSend, FleetMember, FleetWithMembers } from '@tricigo/types';
import { canAddFleetDrivers, fleetStatusBadge, rejectionReason } from '@tricigo/utils/fleet/corporateScreen';
import { linkedMemberCount, withFailedInvitations, withoutPerson } from '@tricigo/utils/fleet/fleetMemberActions';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, Group, List } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { AddDriver } from './AddDriver';
import { DriverRow, type Said } from './DriverRow';
import { FleetEdit } from './FleetEdit';
import { TONES } from './tones';

/** What corporate_accounts.commission_percent is compared with, as in the app. */
const STANDARD_COMMISSION_PERCENT = 15;

interface OwnedFleetProps {
  owned: FleetWithMembers;
  sends: FleetInviteSend[] | null;
  readAgain: () => Promise<unknown>;
  changeDrivers: (next: (now: FleetMember[]) => FleetMember[]) => void;
}

export function OwnedFleet(props: OwnedFleetProps) {
  return (
    <>
      <FleetState owned={props.owned} readAgain={props.readAgain} />
      <Drivers {...props} />
    </>
  );
}

function FleetState({ owned: { fleet, account }, readAgain }: Pick<OwnedFleetProps, 'owned' | 'readAgain'>) {
  const { t } = useTranslation('web');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  // The form leaves the page with the focus in it.
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    setEditing(false);
    box.current?.focus();
  };

  const badge = fleetStatusBadge(account.status);
  const canChange = canAddFleetDrivers(account.status);
  const suspended = account.status === 'suspended' ? rejectionReason(account.suspended_reason) : null;
  const commission = account.status === 'approved' ? account.commission_percent : null;
  return (
    <section aria-labelledby="fleet-name" className={styles.group}>
      <div className={`${styles.cardHead} ${styles.companyHead}`}>
        <h2 id="fleet-name" className={styles.companyName}>{fleet.name}</h2>
        <Badge tone={TONES[badge.variant]}>{t(badge.labelKey)}</Badge>
      </div>
      <div ref={box} tabIndex={-1} className={`${styles.stack} ${styles.focusBox}`}>
        {suspended && <Card padded><p className={styles.text}>{t('fleet.suspended_reason', { reason: suspended })}</p></Card>}
        {account.status === 'pending' && <Card padded><p className={styles.text}>{t('fleet.owner_in_review')}</p></Card>}
        {commission !== null && (
          <Card padded>
            <dl className={styles.amount}>
              <dt>{t('fleet.commission_assigned')}</dt>
              <dd>{commission}%</dd>
            </dl>
            <p className={styles.groupNote}>{t('fleet.commission_reduced', { standard: STANDARD_COMMISSION_PERCENT })}</p>
          </Card>
        )}
        {saved && <FormMessage tone="success">{t('fleet.edit_done')}</FormMessage>}
        {canChange && !editing && (
          <Button wide onClick={() => { setSaved(false); setEditing(true); }}><Icon name="pencil" size={18} />{t('fleet.edit_fleet')}</Button>
        )}
      </div>
      {canChange && editing && (
        <div className={styles.pageEnd}>
          <FleetEdit
            fleet={fleet}
            onCancel={close}
            onFailed={() => { void readAgain(); }}
            onSaved={async () => {
              await readAgain();
              setSaved(true);
              close();
            }}
          />
        </div>
      )}
    </section>
  );
}

function Drivers({ owned: { fleet, account, members: saved }, sends, readAgain, changeDrivers }: OwnedFleetProps) {
  const { t } = useTranslation('web');
  const [uninvited, setUninvited] = useState<FleetMember[]>([]);
  const members = withFailedInvitations(saved, uninvited);
  const { confirm, dialog } = useConfirmDialog();
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  // A form that closes and a row that leaves take the focus with them.
  const box = useRef<HTMLDivElement>(null);
  const say = (next: Said | null) => {
    setSaid(next);
    box.current?.focus();
  };

  const counts = new Map<string, number>();
  for (const { status } of members) counts.set(status, (counts.get(status) ?? 0) + 1);
  const canAdd = canAddFleetDrivers(account.status);
  return (
    <Group title={t('fleet.drivers_heading')}>
      {dialog}
      <div className={styles.stack}>
        <div ref={box} tabIndex={-1} className={`${styles.stack} ${styles.focusBox}`}>
          {said && <FormMessage tone={said.tone}>{said.text}</FormMessage>}
          {members.length > 0 && (
            <Card padded>
              <p className={styles.textStrong}>{t('fleet.members_registered', { active: linkedMemberCount(members), total: members.length })}</p>
              <p className={styles.text}>{[...counts].map(([status, count]) => `${t(`fleet.member_status.${status}`)}: ${count}`).join(' · ')}</p>
            </Card>
          )}
          {canAdd && !adding && (
            <Button wide onClick={() => { setSaid(null); setAdding(true); }}><Icon name="plus" size={18} />{t('fleet.add_driver')}</Button>
          )}
        </div>
        {canAdd && adding && (
          <AddDriver
            fleet={fleet}
            onCancel={() => { setAdding(false); say(null); }}
            onFailed={() => { void readAgain(); }}
            onAdded={({ licenseFailure }) => {
              setAdding(false);
              say(licenseFailure ? { tone: 'error', text: licenseFailure } : { tone: 'success', text: t('fleet.add_driver_done') });
              void readAgain();
            }}
          />
        )}
        {members.length === 0 ? (
          <CardMessage>{t('fleet.members_empty')}</CardMessage>
        ) : (
          <List label={t('fleet.drivers_heading')}>
            {members.map((member) => (
              <DriverRow
                key={member.id}
                member={member}
                uninvited={uninvited.some((m) => m.id === member.id)}
                sends={sends}
                account={account}
                confirm={confirm}
                onLicense={(path) => changeDrivers((now) => now.map((m) => (m.id === member.id ? { ...m, license_doc_path: path } : m)))}
                onGone={() => {
                  setUninvited((now) => withoutPerson(now, member));
                  changeDrivers((now) => now.filter((m) => m.id !== member.id));
                }}
                onReinvited={(done) => setUninvited((now) => [...withoutPerson(now, member), ...(done ? [] : [member])])}
                onSaid={say}
                readAgain={readAgain}
              />
            ))}
          </List>
        )}
      </div>
    </Group>
  );
}
