'use client';

/**
 * Blocked users (TG-18, point 1). Web parity of the rider app's
 * apps/client/app/profile/blocked-users.tsx: the people the rider blocked
 * (block_user, 00436), with an unblock per row. Blocking is mutual for
 * matching: dispatch_ride (00437) never pairs the two again.
 *
 * profile/layout.tsx already sends a visitor without a session to /login.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { blockService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { BlockedUser } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';

type Notice = { kind: 'ok' | 'error'; text: string };

function PersonIcon() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

export default function BlockedUsersPage() {
  const { t } = useTranslation('web');
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // The unblocked row leaves the page with the focus in it: put the focus on
  // the title so a keyboard or screen-reader user keeps their place.
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Every read and every unblock takes a number: a read that answers after a
  // newer one, or after an unblock, would put back a list that is no longer true.
  const generation = useRef(0);
  const unblocking = useRef(false);
  // Whether a current read supplied a usable list: a discarded response
  // cannot turn a later failure into a refresh with a list to keep.
  const loaded = useRef(false);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const list = await blockService.getBlockedUsers();
      if (mine === generation.current) {
        loaded.current = true;
        setBlocked(list);
      }
    } catch (err) {
      console.error('Error loading blocked users:', err);
      if (mine === generation.current) setLoadFailed(true);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Read the list again when the tab comes back (TG-18): someone blocked in
  // another tab or on the phone showed up only after a reload. Quietly, with no
  // skeleton and no move of the focus; a failure keeps the list on screen and
  // only shows the error when there was no list to keep.
  const readAgain = useCallback(async () => {
    if (unblocking.current) return;
    const mine = ++generation.current;
    try {
      const list = await blockService.getBlockedUsers();
      if (mine !== generation.current) return;
      loaded.current = true;
      setBlocked(list);
      setLoadFailed(false);
      setLoading(false);
    } catch (err) {
      console.error('Error reading blocked users again:', err);
      if (mine === generation.current && !loaded.current) {
        setLoadFailed(true);
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'hidden') void readAgain();
    };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [readAgain]);

  async function handleUnblock(item: BlockedUser) {
    if (unblockingId) return;
    const name = item.full_name || t('block.this_user', { ns: 'common' });
    const question = `${t('block.unblock_title', { ns: 'common' })}\n\n${t('block.unblock_confirm', { ns: 'common', name })}`;
    if (!window.confirm(question)) return;
    setUnblockingId(item.blocked_id);
    unblocking.current = true;
    setNotice(null);
    try {
      await blockService.unblockUser(item.blocked_id);
      generation.current++;
      setBlocked((prev) => prev.filter((u) => u.blocked_id !== item.blocked_id));
      setNotice({ kind: 'ok', text: t('block.unblocked_ok', { ns: 'common' }) });
      titleRef.current?.focus();
    } catch (err) {
      console.error('Error unblocking user:', err);
      setNotice({ kind: 'error', text: t('blocked_users.unblock_failed') });
    } finally {
      unblocking.current = false;
      setUnblockingId(null);
    }
  }

  const noticeStyle = (kind: Notice['kind']) => ({
    margin: '0 0 1rem',
    padding: '0.6rem 0.75rem',
    borderRadius: '0.6rem',
    fontSize: '0.85rem',
    color: 'var(--text-primary)',
    background: kind === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(0,200,83,0.1)',
    border: `1px solid ${kind === 'error' ? 'rgba(239,68,68,0.45)' : 'rgba(0,200,83,0.45)'}`,
  });

  const boxStyle = {
    background: 'var(--bg-card)',
    borderRadius: '1rem',
    border: '1px solid var(--border-light)',
    padding: '2rem 1.25rem',
    textAlign: 'center' as const,
    marginBottom: '1.5rem',
  };

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1rem' }}>
        <Link href="/profile" aria-label={t('back', { ns: 'common', defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 ref={titleRef} tabIndex={-1} style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0, outline: 'none' }}>
          {t('block.blocked_users', { ns: 'common' })}
        </h1>
      </div>

      <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 1.5rem' }}>
        {t('block.blocked_users_desc', { ns: 'common' })}
      </p>

      {/* Mounted before anything happens, so screen readers announce the
          text when it appears. */}
      <div role="status">
        {notice?.kind === 'ok' && <p style={noticeStyle('ok')}>{notice.text}</p>}
      </div>
      {notice?.kind === 'error' && <p role="alert" style={noticeStyle('error')}>{notice.text}</p>}

      {loading ? (
        <WebSkeletonList count={2} />
      ) : loadFailed ? (
        <div style={boxStyle}>
          <p role="alert" style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 1rem' }}>
            {t('blocked_users.load_error')}
          </p>
          <button
            type="button"
            onClick={load}
            style={{
              padding: '0.65rem 1.25rem', background: 'transparent', color: 'var(--text-primary)',
              border: '1px solid var(--primary)', borderRadius: '0.5rem', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
            }}
          >
            {t('blocked_users.retry')}
          </button>
        </div>
      ) : blocked.length === 0 ? (
        <div style={boxStyle}>
          <p style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)', margin: '0 0 0.35rem' }}>
            {t('block.no_blocked', { ns: 'common' })}
          </p>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
            {t('block.no_blocked_desc', { ns: 'common' })}
          </p>
        </div>
      ) : (
        <ul style={{
          listStyle: 'none',
          margin: '0 0 1.5rem',
          padding: 0,
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          overflow: 'hidden',
        }}>
          {blocked.map((item, index) => {
            const name = item.full_name || t('block.this_user', { ns: 'common' });
            const busy = unblockingId === item.blocked_id;
            return (
              <li
                key={item.blocked_id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '1rem 1.25rem',
                  borderBottom: index < blocked.length - 1 ? '1px solid var(--border-light)' : 'none',
                }}
              >
                {item.avatar_url ? (
                  <img
                    src={item.avatar_url}
                    alt=""
                    width={40}
                    height={40}
                    style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover', marginRight: '0.9rem', flexShrink: 0 }}
                  />
                ) : (
                  <div style={{
                    width: 40, height: 40, borderRadius: '50%', background: 'var(--bg-page)', color: 'var(--primary-text)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: '0.9rem', flexShrink: 0,
                  }}>
                    <PersonIcon />
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {name}
                  </p>
                  {item.reason ? (
                    <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>{item.reason}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => handleUnblock(item)}
                  aria-disabled={unblockingId !== null}
                  aria-label={`${t('block.unblock', { ns: 'common' })}: ${name}`}
                  style={{
                    marginLeft: '0.75rem',
                    padding: '0.5rem 0.85rem',
                    borderRadius: '0.5rem',
                    border: '1px solid var(--border)',
                    background: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: unblockingId !== null ? 'default' : 'pointer',
                    opacity: unblockingId !== null && !busy ? 0.6 : 1,
                    flexShrink: 0,
                  }}
                >
                  {busy ? t('blocked_users.unblocking') : t('block.unblock', { ns: 'common' })}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
