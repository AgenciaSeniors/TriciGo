'use client';

/**
 * Block or report the driver of a ride (TG-18, point 1; Apple Guideline 1.2).
 *
 * The web parity of the rider app's safety actions: the "⋮" menu of the chat
 * (apps/client/app/chat/[rideId].tsx) and the block button of the ride detail
 * (apps/client/app/ride/[id].tsx). Same services as the app:
 * blockService.blockUser (block_user RPC, takes the driver's users.id) and
 * incidentService.reportRideDriver (an incident_reports row the safety team
 * reads in the panel).
 *
 * - origin 'chat': a "⋮" button for the chat header that opens a small panel.
 * - origin 'ride_detail': a card for the ride detail.
 *
 * Both ask before acting, like the app's Alert, and say what happened. A
 * failure says so and keeps the button usable; it never shows the server's
 * raw text.
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { blockService, incidentService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';

export interface DriverSafetyActionsProps {
  rideId: string;
  /** The rider's users.id (the session's user). */
  reporterId: string;
  /** The driver's users.id (RideWithDriver.driver_user_id), not driver_profiles.id. */
  driverUserId: string;
  origin: 'chat' | 'ride_detail';
}

type Notice = { kind: 'ok' | 'error'; text: string };

function BanIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
    </svg>
  );
}

function FlagIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="5" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="12" cy="19" r="2" />
    </svg>
  );
}

export function DriverSafetyActions({ rideId, reporterId, driverUserId, origin }: DriverSafetyActionsProps) {
  const { t } = useTranslation('web');
  const [busy, setBusy] = useState<'block' | 'report' | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [reported, setReported] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // The question is a dialog on the page, not window.confirm() (TG-135).
  const { confirm, dialog, isOpen: asking } = useConfirmDialog();

  // The chat's panel closes on Escape (focus goes back to the toggle) and on a
  // tap or click outside it.
  useEffect(() => {
    // While the question is open, its own Escape and backdrop answer it.
    if (origin !== 'chat' || !open || asking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    const onPointer = (e: Event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [origin, open, asking]);

  async function handleBlock() {
    if (busy || blocked) return;
    const ok = await confirm({
      title: t('block.confirm_title', { ns: 'common' }),
      message: t('block.confirm_msg', { ns: 'common' }),
      confirmLabel: t('block.block_driver', { ns: 'common' }),
      destructive: true,
    });
    if (!ok) return;
    setBusy('block');
    setNotice(null);
    try {
      await blockService.blockUser(driverUserId);
      setBlocked(true);
      setNotice({ kind: 'ok', text: t('driver_safety.blocked_ok') });
    } catch (err) {
      console.error('Block driver failed:', err);
      setNotice({ kind: 'error', text: t('driver_safety.action_failed') });
    } finally {
      setBusy(null);
    }
  }

  async function handleReport() {
    if (busy || reported) return;
    const ok = await confirm({
      title: t('driver_safety.report_confirm_title'),
      message: t('driver_safety.report_confirm_msg'),
      confirmLabel: t('driver_safety.report'),
      destructive: true,
    });
    if (!ok) return;
    setBusy('report');
    setNotice(null);
    try {
      await incidentService.reportRideDriver({ rideId, reporterId, driverUserId, origin });
      setReported(true);
      setNotice({ kind: 'ok', text: t('driver_safety.reported_ok') });
    } catch (err) {
      console.error('Report driver failed:', err);
      setNotice({ kind: 'error', text: t('driver_safety.action_failed') });
    } finally {
      setBusy(null);
    }
  }

  const blockLabel = blocked
    ? t('block.blocked_ok', { ns: 'common' })
    : busy === 'block'
      ? t('driver_safety.blocking')
      : t('block.block_driver', { ns: 'common' });
  const reportLabel = reported
    ? t('driver_safety.reported')
    : busy === 'report'
      ? t('driver_safety.reporting')
      : t('driver_safety.report');

  const actionStyle = (danger: boolean, disabled: boolean): CSSProperties => ({
    display: 'flex',
    alignItems: 'center',
    gap: '0.6rem',
    width: '100%',
    padding: '0.75rem 1rem',
    borderRadius: '0.75rem',
    border: `1px solid ${danger ? 'var(--error)' : 'var(--border)'}`,
    background: 'var(--bg-card)',
    color: 'var(--text-primary)',
    fontSize: '0.9rem',
    fontWeight: 600,
    textAlign: 'left',
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.65 : 1,
  });

  const noticeStyle = (kind: Notice['kind']): CSSProperties => ({
    margin: '0.5rem 0 0',
    padding: '0.6rem 0.75rem',
    borderRadius: '0.6rem',
    fontSize: '0.82rem',
    color: 'var(--text-primary)',
    background: kind === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(0,200,83,0.1)',
    border: `1px solid ${kind === 'error' ? 'rgba(239,68,68,0.45)' : 'rgba(0,200,83,0.45)'}`,
  });

  const blockDone = busy !== null || blocked;
  const reportDone = busy !== null || reported;

  // aria-disabled, not disabled: a disabled button drops the keyboard focus
  // to the page, and the person would lose their place after a success.
  const actions = (
    <div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <button
          type="button"
          onClick={handleBlock}
          aria-disabled={blockDone}
          style={actionStyle(true, blockDone)}
        >
          <BanIcon />
          <span>{blockLabel}</span>
        </button>
        <button
          type="button"
          onClick={handleReport}
          aria-disabled={reportDone}
          style={actionStyle(false, reportDone)}
        >
          <FlagIcon />
          <span>{reportLabel}</span>
        </button>
      </div>
      {/* Mounted before anything happens, so screen readers announce the
          text when it appears. */}
      <div role="status">
        {notice?.kind === 'ok' && <p style={noticeStyle('ok')}>{notice.text}</p>}
      </div>
      {notice?.kind === 'error' && <p role="alert" style={noticeStyle('error')}>{notice.text}</p>}
    </div>
  );

  if (origin === 'ride_detail') {
    return (
      <section
        aria-labelledby={`${panelId}-title`}
        style={{ padding: '1rem', borderRadius: '0.75rem', border: '1px solid var(--border-light)', background: 'var(--bg-card)' }}
      >
        <h2
          id={`${panelId}-title`}
          style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', margin: '0 0 0.35rem', textTransform: 'uppercase', fontWeight: 600 }}
        >
          {t('driver_safety.title')}
        </h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
          {t('driver_safety.card_desc')}
        </p>
        {actions}
        {dialog}
      </section>
    );
  }

  return (
    <div ref={wrapperRef} style={{ marginLeft: 'auto', position: 'relative' }}>
      {dialog}
      <button
        ref={toggleRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('driver_safety.menu_label')}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        style={{
          width: 40,
          height: 40,
          borderRadius: '50%',
          border: '1px solid var(--border-light)',
          background: 'var(--bg-page)',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
        }}
      >
        <MoreIcon />
      </button>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={t('driver_safety.title')}
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 0.5rem)',
            zIndex: 20,
            width: 'min(260px, calc(100vw - 2rem))',
            padding: '0.75rem',
            borderRadius: '0.9rem',
            border: '1px solid var(--border-light)',
            background: 'var(--bg-card)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
          }}
        >
          {actions}
        </div>
      )}
    </div>
  );
}
