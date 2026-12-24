'use client';

import { useRef, useState } from 'react';
import { blockService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { BlockedUser } from '@tricigo/types';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button } from '@/components/ui/Button';
import { List, Row } from '@/components/ui/Group';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

/**
 * Blocked users (TG-18, point 1). Web parity of the rider app's
 * apps/client/app/profile/blocked-users.tsx: the people the rider blocked
 * (block_user, 00436), with an unblock per row. Blocking is mutual for
 * matching: dispatch_ride (00437) never pairs the two again.
 */
export default function BlockedUsersPage() {
  const { t } = useTranslation('web');
  const { userId } = useSessionUserId();
  // Read again when the tab comes back: someone blocked in another tab or on
  // the phone showed up only after a reload (TG-18).
  const blocked = useRead(userId, () => blockService.getBlockedUsers(), { refresh: true });
  const [unblocking, setUnblocking] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const { confirm, dialog } = useConfirmDialog();
  // The unblocked row leaves the page with the focus in it: put the focus on
  // the title so a keyboard or screen-reader user keeps their place.
  const titleRef = useRef<HTMLHeadingElement>(null);

  const nameOf = (person: BlockedUser) => person.full_name || t('block.this_user', { ns: 'common' });

  async function handleUnblock(person: BlockedUser) {
    const sure = await confirm({
      title: t('block.unblock_title', { ns: 'common' }),
      message: t('block.unblock_confirm', { ns: 'common', name: nameOf(person) }),
      confirmLabel: t('block.unblock', { ns: 'common' }),
    });
    if (!sure) return;
    setUnblocking(person.blocked_id);
    setNotice(null);
    try {
      await blockService.unblockUser(person.blocked_id);
      blocked.change((now) => now.filter((other) => other.blocked_id !== person.blocked_id));
      setNotice({ tone: 'success', text: t('block.unblocked_ok', { ns: 'common' }) });
      titleRef.current?.focus();
    } catch (err) {
      console.error('Error unblocking user:', err);
      setNotice({ tone: 'error', text: t('blocked_users.unblock_failed') });
    } finally {
      setUnblocking(null);
    }
  }

  const list = blocked.data;
  return (
    <AccountPage
      title={t('block.blocked_users', { ns: 'common' })}
      lead={t('block.blocked_users_desc', { ns: 'common' })}
      titleRef={titleRef}
    >
      {dialog}
      {blocked.failed ? (
        <WebErrorState title={t('blocked_users.load_error')} onRetry={blocked.reload} retrying={blocked.busy} />
      ) : !list ? (
        <WebSkeletonRows count={2} />
      ) : list.length === 0 ? (
        <WebEmptyState
          icon="ban"
          title={t('block.no_blocked', { ns: 'common' })}
          description={t('block.no_blocked_desc', { ns: 'common' })}
        />
      ) : (
        <List>
          {list.map((person) => (
            <Row
              key={person.blocked_id}
              photo={person.avatar_url}
              icon="person"
              title={nameOf(person)}
              detail={person.reason}
              end={
                <Button
                  small
                  busy={unblocking !== null}
                  aria-label={`${t('block.unblock', { ns: 'common' })}: ${nameOf(person)}`}
                  onClick={() => { void handleUnblock(person); }}
                >
                  {unblocking === person.blocked_id ? t('blocked_users.unblocking') : t('block.unblock', { ns: 'common' })}
                </Button>
              }
            />
          ))}
        </List>
      )}
      {notice && <FormMessage tone={notice.tone}>{notice.text}</FormMessage>}
    </AccountPage>
  );
}
