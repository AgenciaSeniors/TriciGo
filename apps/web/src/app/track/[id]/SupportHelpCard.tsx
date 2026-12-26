'use client';

// Support-assisted matching (00628), the web side of the rider app's SearchingView: while the
// ride is searching, the vehicle-type change support proposed (Aceptar / Rechazar), and from
// 45 s the "Pedir ayuda" link, which alerts support and opens WhatsApp with the ride code, the
// pickup and the destination. Without 00628 both stay quiet: getPendingProposal answers null and
// requestHelp never throws, so the WhatsApp link still works.

import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { isProposalGone, rideAssistService, useSupportPhones, type ServiceProposal } from '@tricigo/api';
import {
  formatCUP,
  formatPhoneForDisplay,
  rideShortCode,
  searchHelpAvailable,
  supportHelpPhone,
  supportHelpWhatsAppText,
  waMeLink,
} from '@tricigo/utils';
import { useSupportPhone } from '@/lib/useSupportPhone';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { TrackNotice } from '../TrackNotice';

interface Props {
  rideId: string;
  /** Written on WhatsApp under the ride code. */
  pickupAddress: string | null;
  dropoffAddress: string | null;
  /** When the search started, in ms: searchStartedAtMs(ride). */
  startedAtMs: number;
  sharedRide: boolean;
  /** Drivers with the card open now: while there is one, "Pedir ayuda" waits (TG-107). */
  reviewingDriverCount: number;
  /** Re-reads the ride, so an accepted change shows without waiting for the 3 s poll. */
  onChanged: () => void;
}

function mmss(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// Whole seconds left on the proposal. Counts down the server's own `expires_in_s` from the moment
// the answer arrived, so a device whose clock is minutes off still shows the full window; against
// a server that predates `expires_in_s` it falls back to `expires_at` on the device's clock.
function secondsLeft(proposal: ServiceProposal, nowMs: number): number {
  if (typeof proposal.expires_in_s === 'number' && Number.isFinite(proposal.expires_in_s)) {
    // The 1 s tick can lag a fresh answer; never count a negative elapsed time.
    const elapsedMs = Math.max(0, nowMs - proposal.received_at_ms);
    return Math.floor(proposal.expires_in_s - elapsedMs / 1000);
  }
  return Math.floor((new Date(proposal.expires_at).getTime() - nowMs) / 1000);
}

export function SupportHelpCard({ rideId, pickupAddress, dropoffAddress, startedAtMs, sharedRide, reviewingDriverCount, onChanged }: Props) {
  const { t } = useTranslation('web');
  const { phone: contactPhone } = useSupportPhone();
  const configPhones = useSupportPhones();
  const [now, setNow] = useState(() => Date.now());
  const [proposal, setProposal] = useState<ServiceProposal | null>(null);
  const [answeredId, setAnsweredId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [helpSent, setHelpSent] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);

  const loadProposal = useCallback(async () => {
    try {
      setProposal(await rideAssistService.getPendingProposal(rideId));
    } catch {
      // Keep what is shown; the next poll retries.
    }
  }, [rideId]);

  useEffect(() => {
    void loadProposal();
    const id = setInterval(loadProposal, 5_000);
    return () => clearInterval(id);
  }, [loadProposal]);

  const typeName = (slug: string) => t(`rides.service_${slug}`, { defaultValue: slug });

  const oneAtATime = useOneAtATime();
  const respond = (p: ServiceProposal, accept: boolean) => oneAtATime(async () => {
    setBusy(true);
    setNotice(null);
    try {
      await rideAssistService.respondProposal(p.id, accept);
      setAnsweredId(p.id);
      if (accept) {
        setNotice(t('track.support_proposal_accepted', { type: typeName(p.to_service_type) }));
        onChanged();
      }
    } catch (err) {
      if (isProposalGone(err)) {
        setAnsweredId(p.id);
        setNotice(t('track.support_proposal_gone'));
      } else {
        setNotice(t('track.support_proposal_failed'));
      }
    } finally {
      setBusy(false);
    }
  });

  const left = proposal ? secondsLeft(proposal, now) : 0;
  const shown = proposal && proposal.id !== answeredId && left > 0 ? proposal : null;
  const showHelp = searchHelpAvailable(Math.floor((now - startedAtMs) / 1000), reviewingDriverCount);
  const helpText = supportHelpWhatsAppText((line, vars) => t(`track.support_help_whatsapp_${line}`, vars), {
    id: rideId,
    pickup_address: pickupAddress,
    dropoff_address: dropoffAddress,
  });
  // The link's own target (the operator on shift, else the first number set in platform_config,
  // 00682); on click the ride owner's number replaces it when the server names one.
  const helpUrl = waMeLink(supportHelpPhone(null, contactPhone, configPhones), helpText);

  // Opens the tab inside the click (a window.open after an await is blocked as a popup), then
  // points it at the ride owner's number once the server answers (at most 4 s, like the app),
  // else the operator on shift, else the first configured number. Never navigates the tracking
  // tab away: when the tab was blocked or closed, the notice gives the number and the ride code.
  const onHelpClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setHelpSent(true);
    void (async () => {
      const code = rideShortCode(rideId);
      const res = await Promise.race([
        rideAssistService.requestHelp(rideId),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
      ]);
      const target = supportHelpPhone(res?.supportPhone, contactPhone, configPhones);
      const url = waMeLink(target, helpText);
      if (url && tab && !tab.closed) {
        tab.location.href = url;
        return;
      }
      if (tab && !tab.closed) tab.close();
      setNotice(t('track.support_help_no_whatsapp', { code, phone: formatPhoneForDisplay(target) }));
    })();
  };

  return (
    <>
      {shown && (
        <TrackNotice
          role="alert"
          title={t('track.support_proposal_title')}
          actions={(
            <>
              <button type="button" className="track-btn track-btn--primary" disabled={busy} onClick={() => void respond(shown, true)}>
                {t('track.support_proposal_accept')}
              </button>
              <button type="button" className="track-btn" disabled={busy} onClick={() => void respond(shown, false)}>
                {t('track.support_proposal_reject')}
              </button>
            </>
          )}
        >
          <p><strong>{t('track.support_proposal_body', { type: typeName(shown.to_service_type), price: formatCUP(shown.to_fare_cup) })}</strong></p>
          <p>{t('track.support_proposal_before', { type: typeName(shown.from_service_type), price: formatCUP(shown.from_fare_cup) })}</p>
          {sharedRide && shown.to_service_type !== 'triciclo_basico' && <p>{t('track.support_proposal_shared_note')}</p>}
          <p>{t('track.support_proposal_expires', { time: mmss(left) })}</p>
        </TrackNotice>
      )}

      {/* Always in the page, so what it says when an answer arrives is read out. */}
      <p role="status" className={notice ? 'track-card track-text' : 'sr-only'}>{notice}</p>

      {showHelp && (
        <div className="track-card">
          <a href={helpUrl ?? '#'} target="_blank" rel="noopener noreferrer" onClick={onHelpClick} className="track-btn track-btn--block">
            {helpSent ? t('track.support_help_again') : t('track.support_help_cta')}
          </a>
          {!helpSent && <p className="track-text" style={{ marginTop: '0.5rem' }}>{t('track.support_help_hint')}</p>}
        </div>
      )}
    </>
  );
}
