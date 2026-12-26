'use client';

/**
 * A support ticket and its conversation (web parity of the rider app's
 * ticket-detail). The person answers here until support resolves it.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useParams } from 'next/navigation';
import { supportService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { TicketMessage } from '@tricigo/types';
import { supportTicketId } from '@tricigo/utils/supportTicketPush';
import { FormMessage } from '@/components/FormField';
import { SignedIn } from '@/components/SignedIn';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeleton, WebSkeletonList } from '@/components/WebSkeleton';
import { TicketBadge, useTicketText } from '@/components/support/ticketText';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { onNotification } from '@/lib/inbox';
import { formatProfileDate } from '@/lib/profileDate';
import { isUuid } from '@/lib/supportReport';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

export default function TicketDetailPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  // The key: a send or a read of the ticket seen before never touches this one,
  // also when the person goes back to it (TG-328).
  return <SignedIn><TicketThread key={ticketId} ticketId={ticketId} /></SignedIn>;
}

async function readThread(ticketId: string) {
  // A broken link is a ticket that does not exist, not a failed read.
  if (!isUuid(ticketId)) return { ticket: null, messages: [] };
  const [ticket, messages] = await Promise.all([
    supportService.getTicket(ticketId),
    supportService.getMessages(ticketId),
  ]);
  return { ticket, messages };
}

function TicketThread({ ticketId }: { ticketId: string }) {
  const { t, i18n } = useTranslation('web');
  const { statusOf } = useTicketText();
  const { userId } = useSessionUserId();
  const thread = useRead(userId, () => readThread(ticketId), { refresh: true });
  const { reload } = thread;
  // Support's answer shows up while the page is open: it comes with a notification (00732).
  useEffect(() => {
    if (!userId) return;
    return onNotification(userId, (notification) => {
      if (supportTicketId(notification.data) === ticketId) void reload();
    });
  }, [userId, ticketId, reload]);

  const back = { href: '/support', label: t('support.title') };
  if (thread.failed) {
    return (
      <AccountPage title={t('support.ticket_title')} back={back}>
        <WebErrorState title={t('account.ticket_load_error')} onRetry={reload} retrying={thread.busy} />
      </AccountPage>
    );
  }
  if (!thread.data) {
    return (
      <AccountPage title={t('support.ticket_title')} back={back} lead={<WebSkeleton width="96px" height="1.5rem" rounded="999px" />}>
        <WebSkeletonList count={2} />
      </AccountPage>
    );
  }
  const { ticket, messages } = thread.data;
  if (!ticket) {
    return (
      <AccountPage title={t('support.ticket_title')} back={back}>
        <WebEmptyState
          icon="ticket"
          title={t('account.ticket_not_found')}
          description={t('account.ticket_not_found_desc')}
          action={{ label: t('support.title'), href: '/support' }}
        />
      </AccountPage>
    );
  }

  const bubbles = [
    // What the ticket was opened with is the first message.
    ...(ticket.description ? [{ id: ticket.id, text: ticket.description, at: ticket.created_at, own: true }] : []),
    ...messages.map((m) => ({ id: m.id, text: m.message, at: m.created_at, own: m.sender_id === userId && !m.is_admin })),
  ];
  const closed = ticket.status === 'closed' || ticket.status === 'resolved';
  return (
    <AccountPage title={ticket.subject} back={back} lead={<TicketBadge status={ticket.status} />}>
      {bubbles.length === 0
        ? <CardMessage>{t('common:profile.ticket_no_messages')}</CardMessage>
        : (
          <ol role="list" className={styles.thread}>
            {bubbles.map((bubble) => (
              <li key={bubble.id} className={bubble.own ? `${styles.bubble} ${styles.bubbleOwn}` : styles.bubble}>
                <p className={styles.bubbleText}>{bubble.text}</p>
                <p className={styles.bubbleMeta}>
                  {bubble.own ? t('account.ticket_you') : t('common:profile.support_label')}
                  {' · '}
                  <time dateTime={bubble.at}>
                    {formatProfileDate(bubble.at, i18n.language, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                  </time>
                </p>
              </li>
            ))}
          </ol>
        )}
      {closed ? (
        <div className={styles.threadFoot}>
          <CardMessage action={<ButtonLink small href="/support">{t('support.new_ticket')}</ButtonLink>}>
            {t('common:profile.ticket_closed_message', { status: statusOf(ticket.status).toLowerCase() })}
          </CardMessage>
        </div>
      ) : (
        userId && <Composer ticketId={ticketId} userId={userId} onSent={(message) => {
          // The reply shows even when the thread cannot be read again; the read brings the ticket's new status.
          thread.change((now) => ({ ...now, messages: [...now.messages.filter((other) => other.id !== message.id), message] }));
          void reload();
        }} />
      )}
      <ThreadEnd count={messages.length} />
    </AccountPage>
  );
}

/** Keeps the newest message in sight, right above the field: at once when the page opens, gently when one arrives. */
function ThreadEnd({ count }: { count: number }) {
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (count > (seen.current ?? 0)) {
      end.current?.scrollIntoView({ block: 'nearest', behavior: seen.current === null ? 'instant' : 'smooth' });
    }
    seen.current = count;
  }, [count]);
  return <div ref={end} />;
}

/**
 * TG-328: the field keeps what the rider typed while the reply is on its way. A
 * failed send says so beside the field and leaves it as it is; a success only
 * clears the field if it still holds what was sent. One send at a time.
 */
function Composer({ ticketId, userId, onSent }: { ticketId: string; userId: string; onSent: (message: TicketMessage) => void }) {
  const { t } = useTranslation('web');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (!body || lock.current) return;
    lock.current = true;
    setSending(true);
    setFailed(false);
    try {
      const message = await supportService.sendMessage({ ticket_id: ticketId, sender_id: userId, message: body });
      setText((now) => (now === text ? '' : now));
      onSent(message);
    } catch (err) {
      console.error('Could not send the reply:', err);
      setFailed(true);
    } finally {
      lock.current = false;
      setSending(false);
    }
  }

  // Enter sends, as before the field had more than one line. Not while an accent or a word is being composed.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  const label = t('common:profile.ticket_message_placeholder');
  return (
    <form onSubmit={send} className={`${styles.threadFoot} ${styles.composer}`}>
      {failed && <FormMessage tone="error">{t('common:profile.ticket_send_failed')}</FormMessage>}
      <div className={styles.composerRow}>
        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={label}
          aria-label={label}
          className={`input-base ${styles.composerField}`}
        />
        <Button type="submit" look="primary" aria-label={t('support.send_message_aria')} disabled={!text.trim()} busy={sending}>
          <Icon name="send" />
        </Button>
      </div>
    </form>
  );
}
