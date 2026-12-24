'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import { notificationService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { AppNotification } from '@tricigo/types';
import { cubaTimeZone } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { SignedIn } from '@/components/SignedIn';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button } from '@/components/ui/Button';
import { Choices } from '@/components/ui/Choice';
import { Group, List } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { inboxRead, onNotification, useUnreadCount } from '@/lib/inbox';
import { notificationHref, notificationIcon } from '@/lib/inboxLink';
import { formatProfileDate } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

type Filter = 'all' | 'unread';
/** As the app's inbox. */
const PAGE = 20;

export default function NotificationsPage() {
  return <SignedIn><Inbox /></SignedIn>;
}

interface InboxPage {
  rows: AppNotification[];
  /** There are older ones. */
  more: boolean;
  /** What the page worked out after "Marcar todas": the server has not said yet what is left. */
  unsure?: boolean;
}

/** In one request. The server gives 1,000 rows at most, and does not say when it cut the answer. */
const BATCH = 200;

/** The newest `size`, and one more to know whether "Ver más" would bring anything. */
async function readInbox(userId: string, filter: Filter, size: number): Promise<InboxPage> {
  const rows: AppNotification[] = [];
  while (rows.length <= size) {
    const limit = Math.min(size + 1 - rows.length, BATCH);
    const next = await notificationService.getInboxNotifications(userId, { unreadOnly: filter === 'unread', limit, before: rows.at(-1) });
    rows.push(...next);
    if (next.length < limit) break;
  }
  return { rows: rows.slice(0, size), more: rows.length > size };
}

function Inbox() {
  const { t } = useTranslation('web');
  const { userId } = useSessionUserId();
  const [filter, setFilter] = useState<Filter>('all');
  const unread = useUnreadCount(userId);
  const [marking, setMarking] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  // Everything was marked as read: the list below is another one.
  const [marked, setMarked] = useState(0);
  const shown = useRef<AppNotification[]>([]);
  const known = useRef<ReadonlySet<string>>(new Set());

  async function markAll() {
    if (!userId) return;
    known.current = new Set(shown.current.map((row) => row.id));
    setMarking(true);
    setMarkFailed(false);
    try {
      await notificationService.markAllAsRead(userId);
      inboxRead();
      setMarked((n) => n + 1);
    } catch (err) {
      console.error('Could not mark the notifications as read:', err);
      setMarkFailed(true);
    } finally {
      setMarking(false);
    }
  }

  return (
    <AccountPage
      title={t('notifications.title')}
      back={{ href: '/', label: t('notifications.back_home') }}
      lead={
        <div className={styles.inboxState}>
          {/* Nothing until it is known: a count is never invented. */}
          <span role="status">
            {unread === undefined ? '' : unread > 0 ? t('account.inbox_unread', { count: unread }) : t('account.inbox_none_unread')}
          </span>
          {unread !== undefined && unread > 0 && (
            <Button small busy={marking} onClick={() => { void markAll(); }}>{t('notifications.mark_all_read')}</Button>
          )}
        </div>
      }
    >
      <div className={styles.stack}>
        {markFailed && <FormMessage tone="error">{t('account.inbox_mark_error')}</FormMessage>}
        <Choices
          label={t('notifications.filter_label')}
          hidden
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('notifications.filter_all') },
            { value: 'unread', label: t('notifications.filter_unread') },
          ]}
        />
      </div>
      <div className={styles.after}>
        <InboxList key={`${userId} ${filter}`} userId={userId} filter={filter} marked={marked} unread={unread ?? 0} shown={shown} known={known} />
      </div>
    </AccountPage>
  );
}

function InboxList({ userId, filter, marked, unread, shown, known }: {
  userId: string | null;
  filter: Filter;
  /** How many times "Marcar todas" was done. */
  marked: number;
  unread: number;
  /** What this list has on the page. */
  shown: RefObject<AppNotification[]>;
  /** What was on the page when "Marcar todas" was pressed: those are the ones that the server marked for sure. */
  known: RefObject<ReadonlySet<string>>;
}) {
  const { t } = useTranslation('web');
  // A new read brings as many as the person already opened. "Ver más" is a read
  // like the others, with more of them: only the newest answer counts, so an old
  // page never brings back what was marked as read meanwhile. Each time opens
  // twice as many, so that reading them again costs less than having read them.
  const size = useRef(PAGE);
  /** How many "Ver más" asked for. Until they are here, a failure of whichever read brings them is said. */
  const [wanted, setWanted] = useState(0);
  const inbox = useRead(userId, (id) => readInbox(id, filter, size.current), { refresh: true });
  const { reload, change } = inbox;

  useEffect(() => (userId ? onNotification(userId, () => { void reload(); }) : undefined), [userId, reload]);

  shown.current = inbox.data?.rows ?? [];

  // Only what is marked from now on: this list was read after what was marked before it opened.
  const seen = useRef(marked);
  useEffect(() => {
    if (marked === seen.current) return;
    seen.current = marked;
    change((now) => {
      // One that arrived meanwhile stays as it came: only the server can say whether it was marked too.
      const rows = now.rows.map((row) => (known.current.has(row.id) ? { ...row, read: true } : row));
      return filter === 'unread' ? { rows: rows.filter((row) => !row.read), more: false, unsure: true } : { ...now, rows, unsure: true };
    });
    void reload();
  }, [marked, filter, change, reload, known]);

  function showOlder(shown: number) {
    size.current = Math.max(PAGE, shown) * 2;
    setWanted(size.current);
    void reload();
  }

  if (inbox.failed) {
    return <WebErrorState title={t('notifications.error_loading')} onRetry={reload} retrying={inbox.busy} />;
  }
  if (!inbox.data) return <WebSkeletonRows count={5} />;
  const { rows, more, unsure } = inbox.data;
  // The list could not be read again when it had to change: an empty one is not "you have none".
  const outdated = inbox.stale && (unsure || (rows.length === 0 && unread > 0));
  if (rows.length === 0) {
    if (outdated) return <WebErrorState title={t('notifications.error_loading')} onRetry={reload} retrying={inbox.busy} />;
    if (unsure) return <WebSkeletonRows count={2} />;
    return filter === 'unread'
      ? <WebEmptyState icon="bell" title={t('account.inbox_unread_empty')} description={t('account.inbox_unread_empty_desc')} />
      : <WebEmptyState icon="bell" title={t('notifications.empty_title')} description={t('notifications.empty_description')} />;
  }
  const missing = wanted > rows.length;
  return (
    <>
      {outdated && (
        <div className={styles.stack}>
          <WebErrorState compact title={t('account.inbox_refresh_error')} onRetry={reload} retrying={inbox.busy} />
        </div>
      )}
      <InboxDays rows={rows} />
      {more && (
        <div className={styles.after}>
          <Button wide busy={missing && inbox.busy} onClick={() => showOlder(rows.length)}>{t('account.inbox_more')}</Button>
          {missing && inbox.stale && !inbox.busy && <FormMessage tone="error">{t('account.inbox_more_error')}</FormMessage>}
        </div>
      )}
    </>
  );
}

/** The calendar day in Cuba: the server's times are UTC, and the browser can be anywhere. */
const cubaDay = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: cubaTimeZone(date) });

function InboxDays({ rows }: { rows: AppNotification[] }) {
  const { t, i18n } = useTranslation('web');
  const now = Date.now();
  const today = cubaDay(new Date(now));
  const yesterday = cubaDay(new Date(now - 86_400_000));

  const days = new Map<string, AppNotification[]>();
  for (const row of rows) {
    const day = cubaDay(new Date(row.created_at));
    days.set(day, [...(days.get(day) ?? []), row]);
  }

  const titleOf = (day: string, first: AppNotification) => {
    if (day === today) return t('notifications.date_today');
    if (day === yesterday) return t('notifications.date_yesterday');
    return formatProfileDate(first.created_at, i18n.language, { weekday: 'long', day: 'numeric', month: 'long' });
  };
  // The title says the day: today counts how long ago, another day says the hour.
  const timeOf = (day: string, row: AppNotification) => {
    if (day !== today) return formatProfileDate(row.created_at, i18n.language, { hour: 'numeric', minute: '2-digit' });
    const minutes = Math.floor((now - new Date(row.created_at).getTime()) / 60_000);
    if (minutes < 1) return t('notifications.time_now');
    if (minutes < 60) return t('notifications.time_mins_ago', { count: minutes });
    return t('notifications.time_hours_ago', { count: Math.floor(minutes / 60) });
  };

  return [...days].map(([day, items]) => (
    <Group key={day} title={titleOf(day, items[0]!)}>
      <List>
        {items.map((row) => (
          <li key={row.id} className={styles.item}>
            <Link
              href={notificationHref(row)}
              className={`${styles.row} ${styles.action} ${styles.rowTop} ${row.read ? styles.rowSeen : styles.rowNew}`}
              onClick={() => {
                if (row.read) return;
                // The person is on the way to another page: one that could not be marked stays unread.
                notificationService.markAsRead(row.id).then(inboxRead, (err) => { console.error('Could not mark as read:', err); });
              }}
            >
              <span className={styles.rowIcon}><Icon name={notificationIcon(row)} /></span>
              <span className={styles.rowText}>
                {!row.read && <span className="sr-only">{t('account.inbox_unread_mark')}. </span>}
                <span className={styles.rowTitle}>{row.title}</span>
                {row.body && <span className={styles.rowDetail}>{row.body}</span>}
                <time dateTime={row.created_at} className={styles.rowDetail}>{timeOf(day, row)}</time>
              </span>
              {!row.read && <span aria-hidden="true" className={styles.newDot} />}
            </Link>
          </li>
        ))}
      </List>
    </Group>
  ));
}
