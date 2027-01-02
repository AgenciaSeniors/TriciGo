'use client';

import { useState } from 'react';
import { fleetService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { FleetMembership } from '@tricigo/types';
import { formatPhoneForDisplay } from '@tricigo/utils';
import { membershipCard } from '@tricigo/utils/fleet/corporateScreen';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Group, List, Row } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useOneAtATime } from '@/lib/useOneAtATime';

/** The fleets of other people this account drives for, one row each. */
export function Memberships({ memberships, onLeft, onFailed }: {
  memberships: FleetMembership[];
  /** The page says it: the row, and with the last one the whole group, is gone. */
  onLeft: (memberId: string) => void;
  /** It is not known: with the answer lost, the person can be out already. */
  onFailed: () => void;
}) {
  const { t } = useTranslation('web');
  const { confirm, dialog } = useConfirmDialog();
  const [leaving, setLeaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const oneAtATime = useOneAtATime();
  const several = memberships.length > 1;

  const leave = (memberId: string, name: string | null) => oneAtATime(async () => {
    const sure = await confirm({
      title: t('fleet.leave_confirm_title'),
      message: name ? t('fleet.leave_confirm_body_named', { name }) : t('fleet.leave_confirm_body'),
      confirmLabel: t('fleet.leave_fleet'),
      destructive: true,
    });
    if (!sure) return;
    setFailed(null);
    setLeaving(memberId);
    try {
      await fleetService.leaveFleet(memberId);
      onLeft(memberId);
    } catch (err) {
      console.error('Fleet not left:', err);
      setFailed(memberId);
      onFailed();
    } finally {
      setLeaving(null);
    }
  });

  return (
    <Group
      title={several ? t('fleet.your_fleets') : t('fleet.your_fleet')}
      note={`${several ? t('fleet.linked_driver_many', { total: memberships.length }) : t('fleet.linked_driver')} ${t('fleet.linked_commission')}`}
    >
      {dialog}
      <List>
        {memberships.map((m) => {
          // The name and the owner are other people's text: shown as it is, never used for anything else.
          const card = membershipCard(m);
          return (
            <Row
              key={m.member_id}
              title={card.title ?? t('fleet.member_fleet_generic')}
              detail={(
                <>
                  {card.ownerLabel && <span className={styles.line}>{t('fleet.member_run_by', { owner: card.ownerLabel })}</span>}
                  <span className={styles.line}>{`${t('fleet.registered_as')}: ${m.driver_name}`}</span>
                  <span className={styles.line}>{formatPhoneForDisplay(m.driver_phone)}</span>
                </>
              )}
              state={<Badge tone={m.status === 'active' ? 'green' : 'amber'}>{t(m.status === 'active' ? 'fleet.membership_active' : 'fleet.membership_pending')}</Badge>}
              end={card.canLeave && (
                <Button
                  small
                  look="danger"
                  busy={leaving === m.member_id}
                  aria-label={card.title ? t('fleet.leave_fleet_for', { name: card.title }) : undefined}
                  onClick={() => { void leave(m.member_id, card.title); }}
                >
                  {t('fleet.leave_fleet')}
                </Button>
              )}
            />
          );
        })}
      </List>
      {memberships.some((m) => m.member_id === failed) && <FormMessage tone="error">{t('fleet.error_leave_failed')}</FormMessage>}
    </Group>
  );
}
