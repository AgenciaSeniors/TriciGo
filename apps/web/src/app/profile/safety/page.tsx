'use client';

import { formatPhoneForDisplay } from '@tricigo/utils';
import { useCallback, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getSupabaseClient, incidentService, rideService, trustedContactService, useRideGuestLabel } from '@tricigo/api';
import type { IncidentReport, Ride, TrustedContact } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n/web';
import { formatProfileDate } from '@/lib/profileDate';
import { rememberRideShared, rideShareText } from '@/lib/rideShare';
import { useShownAddress } from '@/lib/useShownAddress';
import { supportReportHref } from '@/lib/supportReport';

export default function SafetyPage() {
  const { t, i18n } = useTranslation();
  const { shownAddress } = useShownAddress();
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  // null = not loaded: the page does not claim there are none.
  const [contacts, setContacts] = useState<TrustedContact[] | null>(null);
  const [contactsFailed, setContactsFailed] = useState(false);
  const [activeRides, setActiveRides] = useState<Ride[]>([]);
  const [selectedRideId, setSelectedRideId] = useState('');
  const activeRide = activeRides.find((ride) => ride.id === selectedRideId && ride.customer_id === userId)
    ?? activeRides.find((ride) => ride.customer_id === userId) ?? null;
  const guest = useRideGuestLabel(activeRide, userId, true);
  const [incidents, setIncidents] = useState<IncidentReport[]>([]);
  const [sharing, setSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });
  }, []);

  const loadContacts = useCallback(async () => {
    if (!userId) return;
    setContactsFailed(false);
    try {
      setContacts(await trustedContactService.getContacts(userId));
    } catch (err) {
      console.error('Error loading trusted contacts:', err);
      setContactsFailed(true);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    loadContacts();
    // Active ride (drives the "share my trip" card) + my incident history.
    let current = true;
    const active = rideService.getActiveRides(userId);
    void active.then((rides) => { if (current) setActiveRides(rides); }).catch(() => {});
    return () => { current = false; };
  }, [userId, loadContacts]);

  useEffect(() => {
    if (userId) incidentService.getMyIncidents(userId).then(setIncidents).catch(() => setIncidents([]));
  }, [userId]);

  const handleShareTrip = async () => {
    if (!activeRide) return;
    setSharing(true);
    setShareFeedback(null);
    try {
      let token = await rideService.getShareTokenForRide(activeRide.id);
      if (!token) token = await rideService.generateShareToken(activeRide.id);
      const url = `https://tricigo.com/track/share/${token}`;
      const message = rideShareText(t, activeRide, guest.name, url);
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: 'TriciGo', text: message, url });
        // The ride screen offers "Dejar de compartir" once the rider shared (TG-18, point 7).
        rememberRideShared(activeRide.id);
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        rememberRideShared(activeRide.id);
        setShareFeedback(t('web.share_trip_copied', { defaultValue: 'Enlace copiado al portapapeles' }));
      }
    } catch {
      /* user dismissed the share sheet */
    } finally {
      setSharing(false);
    }
  };

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '1rem' }}>
        <p style={{ color: 'var(--text-secondary)' }}>{t('web.login_required_safety', { defaultValue: 'Inicia sesión para ver la configuración de seguridad' })}</p>
        <Link href="/login" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          {t('web.login', { defaultValue: 'Iniciar sesión' })}
        </Link>
      </div>
    );
  }

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem' }}>
        <Link href="/profile" aria-label={t('back', { defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('web.safety', { defaultValue: 'Centro de seguridad' })}</h1>
      </div>

      {/* SOS Info Section */}
      <div style={{
        background: 'rgba(239,68,68,0.10)',
        borderRadius: '1rem',
        padding: '1.5rem',
        marginBottom: '2rem',
        border: '1px solid rgba(239,68,68,0.3)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
          <div style={{
            width: 40,
            height: 40,
            borderRadius: '50%',
            background: '#e53e3e',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>
          <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0, color: '#c53030' }}>{t('web.sos_button', { defaultValue: 'Botón SOS' })}</h2>
        </div>
        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 1rem', lineHeight: 1.5 }}>
          {t('web.sos_description', { defaultValue: 'Durante un viaje, puedes presionar el botón SOS para alertar a tus contactos de confianza y compartir tu ubicación en tiempo real. Tu seguridad es nuestra prioridad.' })}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {[
            { labelKey: 'safety.police_number', href: 'tel:106' },
            { labelKey: 'safety.ambulance_number', href: 'tel:104' },
            { labelKey: 'safety.fire_number', href: 'tel:105' },
          ].map(({ labelKey, href }) => (
            <a key={href} href={href} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '0.6rem 1.2rem', borderRadius: '0.6rem', background: 'var(--error-button-bg)', color: '#fff', fontWeight: 700, fontSize: '0.875rem', textDecoration: 'none' }}>
              {t(labelKey)}
            </a>
          ))}
        </div>
      </div>

      {/* Trusted contacts, emergency ones marked. They are one list in the database
          (trusted_contacts) and the one the SOS reads; the page used to show the
          emergency contact apart, as if it were something else (TG-136). */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('web.trusted_contacts', { defaultValue: 'Contactos de confianza' })}
        </h2>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', padding: '1.25rem' }}>
          {contacts && contacts.length > 0 ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {contacts.map((contact) => (
                <li key={contact.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '0.5rem 0' }}>
                  <div style={{ minWidth: 0 }}>
                    <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)' }}>{contact.name}</p>
                    <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{formatPhoneForDisplay(contact.phone)}</p>
                  </div>
                  {contact.is_emergency && (
                    <span style={{ background: '#c53030', color: '#fff', fontSize: '0.7rem', fontWeight: 600, padding: '0.15rem 0.5rem', borderRadius: '999px', flexShrink: 0 }}>
                      {t('web.emergency')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : contactsFailed ? (
            <div style={{ textAlign: 'center' }}>
              <p role="alert" style={{ fontSize: '0.9rem', color: 'var(--text-primary)', margin: '0 0 0.75rem' }}>
                {t('web.trusted_contacts_load_error')}
              </p>
              <button
                type="button"
                onClick={loadContacts}
                style={{
                  padding: '0.6rem 1.25rem', background: 'transparent', color: 'var(--text-primary)',
                  border: '1px solid var(--primary)', borderRadius: '0.5rem', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
                }}
              >
                {t('retry')}
              </button>
            </div>
          ) : (
            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: 0, textAlign: 'center' }}>
              {contacts ? t('web.trusted_contacts_hint') : t('loading')}
            </p>
          )}
          <button
            onClick={() => router.push('/profile/trusted-contacts')}
            style={{
              display: 'block',
              width: '100%',
              marginTop: '1rem',
              padding: '0.6rem 1.5rem',
              background: 'transparent',
              color: 'var(--primary-text)',
              border: '1px solid var(--primary)',
              borderRadius: '0.5rem',
              fontSize: '0.85rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {contacts?.length === 0 ? t('web.add_contact_button') : t('web.manage_contacts')}
          </button>
        </div>
      </div>

      {/* Share My Trip — active-trip live-share (parity con handleShareTrip móvil) */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('web.share_trip', { defaultValue: 'Compartir el viaje' })}
        </h2>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', padding: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
            <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'rgba(59,130,246,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </div>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
              {t('web.share_trip_desc', { defaultValue: 'Comparte un enlace de seguimiento en vivo con quien quieras durante el viaje.' })}
            </p>
          </div>
          {activeRide && activeRides.length > 1 && (
            <select className="input-base" aria-label={t('web.share_trip')} value={activeRide.id} disabled={sharing}
              onChange={(event) => { setSelectedRideId(event.target.value); setShareFeedback(null); }}>
              {activeRides.filter((ride) => ride.customer_id === userId).map((ride) => <option key={ride.id} value={ride.id}>
                {t(ride.requester_rides_along === false ? 'web:guest_ride.guest_ride' : 'web:guest_ride.own_ride')}
                {' '}{shownAddress(ride.dropoff_address)}
              </option>)}
            </select>
          )}
          {activeRide ? (
            <button
              onClick={handleShareTrip}
              disabled={sharing}
              style={{ width: '100%', padding: '0.7rem', background: 'var(--primary)', color: 'var(--on-primary)', border: 'none', borderRadius: '0.5rem', fontSize: '0.9rem', fontWeight: 600, cursor: sharing ? 'not-allowed' : 'pointer', opacity: sharing ? 0.7 : 1 }}
            >
              {sharing ? t('web.share_trip_sharing', { defaultValue: 'Compartiendo...' }) : t('web.share_now', { defaultValue: 'Compartir ahora' })}
            </button>
          ) : (
            <p style={{ textAlign: 'center', fontSize: '0.82rem', color: 'var(--text-tertiary)', margin: 0 }}>
              {t('web.share_trip_inactive', { defaultValue: 'Disponible cuando tengas un viaje activo.' })}
            </p>
          )}
          {shareFeedback && (
            <p style={{ textAlign: 'center', fontSize: '0.8rem', color: '#16a34a', margin: '0.5rem 0 0' }}>{shareFeedback}</p>
          )}
        </div>
      </div>

      {/* My Safety Reports — incident history (parity con getMyIncidents móvil) */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('web.my_reports', { defaultValue: 'Mis reportes' })}
        </h2>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', padding: '0.5rem 1.25rem' }}>
          {incidents.length === 0 ? (
            <p style={{ textAlign: 'center', fontSize: '0.85rem', color: 'var(--text-tertiary)', padding: '1rem 0', margin: 0 }}>
              {t('web.no_reports', { defaultValue: 'No tienes reportes de seguridad.' })}
            </p>
          ) : (
            incidents.slice(0, 5).map((incident) => (
              <div key={incident.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem 0', borderBottom: '1px solid var(--border-light)' }}>
                <div>
                  <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                    {t(`web.incident_type_${incident.type}`, { defaultValue: incident.type })}
                  </p>
                  <p style={{ margin: '0.15rem 0 0', fontSize: '0.78rem', color: 'var(--text-tertiary)' }}>
                    {formatProfileDate(incident.created_at, i18n.language)}
                  </p>
                </div>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: incident.status === 'resolved' ? '#16a34a' : 'var(--text-secondary)' }}>
                  {t(`web.incident_status_${incident.status}`, { defaultValue: incident.status })}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Report a problem: the ticket form of /support, opened with the category
          and, during a ride, that ride (TG-18, point 8). /support checks again
          that the ride is the rider's before attaching it. */}
      <div style={{ marginBottom: '2rem' }}>
        <Link
          href={supportReportHref(activeRide?.id)}
          style={{ display: 'block', background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', padding: '1rem 1.25rem', textDecoration: 'none', color: 'var(--text-primary)' }}
        >
          <span style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600 }}>
            {t('web.report_problem')}
          </span>
          <span style={{ display: 'block', marginTop: '0.2rem', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
            {activeRide ? t('web.report_problem_desc_ride') : t('web.report_problem_desc')}
          </span>
        </Link>
      </div>

      {/* Safety Tips */}
      <div style={{
        background: 'rgba(34,197,94,0.10)',
        borderRadius: '1rem',
        padding: '1.25rem',
        border: '1px solid rgba(34,197,94,0.3)',
      }}>
        <h3 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.75rem', color: '#166534' }}>
          {t('web.safety_tips', { defaultValue: 'Consejos de seguridad' })}
        </h3>
        <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <li style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>{t('web.safety_tip_1', { defaultValue: 'Verifica siempre la placa del vehículo antes de abordar' })}</li>
          <li style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>{t('web.safety_tip_2', { defaultValue: 'Comparte el viaje en tiempo real con tus contactos' })}</li>
          <li style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>{t('web.safety_tip_3', { defaultValue: 'Usa el botón SOS si te sientes en peligro' })}</li>
          <li style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>{t('web.safety_tip_4', { defaultValue: 'Califica al conductor después de cada viaje' })}</li>
        </ul>
      </div>
    </main>
  );
}
