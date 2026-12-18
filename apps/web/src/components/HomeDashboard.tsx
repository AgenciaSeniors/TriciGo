'use client';

// Authenticated rider "home" content shown below the booking form on /book,
// parity with the mobile NativeHomeScreen (IdleView) which stacks the booking
// entry + dashboard sections on one screen. Ports the three real rider
// features the web was missing: re-book last ride, active promos, and
// admin announcements. Cosmetic mobile-home chrome (weather, online-driver
// count, inline blog) is intentionally deferred.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { rideService, announcementService, promotionService, partnerPlaceService, type ActivePromotion } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { Ride, PartnerPlace } from '@tricigo/types';
import { announcementCtaWebHref, cubaTimeZone, usableStoredAddress } from '@tricigo/utils';
import type { LocationPreset } from '@tricigo/utils';
import { useShownAddress } from '@/lib/useShownAddress';

/** getRideHistoryFiltered returns the raw rides row: the geography columns
 *  (dropoff_location) arrive as opaque WKB hex STRINGS, not {lat,lng} —
 *  the usable coords live in the trigger-synced dropoff_lat/dropoff_lng
 *  numeric columns (same source getRideWithDriver normalizes from). */
type RawHistoryRide = Ride & { dropoff_lat?: number | null; dropoff_lng?: number | null };

type Announcement = Awaited<ReturnType<typeof announcementService.getActive>>[number];

const sectionLabel: React.CSSProperties = {
  fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)',
  textTransform: 'uppercase', letterSpacing: '0.03em', margin: '0 0 0.6rem',
};

/** HH:MM in Havana time, or '' when the timestamp is missing or unparseable —
 *  Intl throws RangeError on an Invalid Date, and an uncaught throw in render
 *  would take down the whole dashboard, not just the one coupon card. */
function havanaHhmm(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es', {
    hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(d),
  }).format(d);
}

/**
 * Where an announcement leads from /book, the page this renders on: a service
 * to select in the form, another page, or nowhere (a plain "/book" is here).
 */
function announcementTarget(url: string | null): { service: string } | { href: string } | null {
  const href = announcementCtaWebHref(url);
  if (!href) return null;
  const [path, query] = href.split('?');
  if (path !== '/book') return { href };
  const service = new URLSearchParams(query ?? '').get('service');
  return service ? { service } : null;
}

export function HomeDashboard({ userId, onRebook, onSelectService, onApplyPromo }: {
  userId: string;
  /** Prefill the booking dropoff with the chosen location. Used by the re-book
   *  card and by the partner-place cards — both mean "set my destination to
   *  this and take me back to the form". */
  onRebook: (loc: LocationPreset) => void;
  /** Select a service in the booking form ("Enviar paquete" in an announcement). */
  onSelectService: (service: string) => void;
  /** Prefill the booking promo-code field with the tapped promo. */
  onApplyPromo: (code: string) => void;
}) {
  const router = useRouter();
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const [lastRide, setLastRide] = useState<RawHistoryRide | null>(null);
  const [promos, setPromos] = useState<ActivePromotion[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [places, setPlaces] = useState<PartnerPlace[]>([]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    // Last completed ride → 1-tap re-book (parity con la "last ride card").
    // Only keep it when the numeric dropoff coords exist — without them the
    // re-book button would prefill a destination with undefined coordinates.
    rideService.getRideHistoryFiltered({ userId, page: 0, pageSize: 1, status: ['completed'] })
      .then((rides) => {
        const r = rides[0] as RawHistoryRide | undefined;
        if (!cancelled && r && typeof r.dropoff_lat === 'number' && typeof r.dropoff_lng === 'number') {
          setLastRide(r);
        }
      })
      .catch(() => { /* non-critical */ });

    // Active promos — via the SECURITY DEFINER RPC (mig 00476). The
    // promotions table is admin-only under RLS (00321), so the previous
    // direct .from('promotions') read silently returned 0 rows for every
    // customer and this section never rendered. Tolerant: [] on error.
    promotionService.getActivePromotions(6)
      .then((data) => { if (!cancelled) setPromos(data); });

    // Admin announcements (home_announcements, RLS filters inactive/expired).
    announcementService.getActive(null, 6)
      .then((a) => { if (!cancelled) setAnnouncements(a); })
      .catch(() => { /* non-critical */ });

    // Nearby partner places. The reader swallows a missing RPC and returns [],
    // so this is safe before the migrations are applied to prod.
    //
    // Geolocation only — on denial, error or timeout we render nothing, the
    // same rule the mobile carousel follows. Showing a bakery that might be in
    // another province is worse than showing none.
    //
    // /book already holds a geolocation watch, so the permission prompt has
    // been answered by the time this runs; maximumAge lets us reuse that fix
    // instead of waking the GPS again for a list sorted at km granularity.
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          partnerPlaceService.getNearby(pos.coords.latitude, pos.coords.longitude, 8)
            .then((p) => { if (!cancelled) setPlaces(p); });
        },
        () => { if (!cancelled) setPlaces([]); },
        { timeout: 8000, maximumAge: 60000 },
      );
    }

    return () => { cancelled = true; };
  }, [userId]);

  // cta_url stores MOBILE Expo Router paths (every live campaign in prod uses
  // '/(tabs)'-style values) — pushing them raw 404'd on Next (PASS2 P1).
  // announcementCtaWebHref translates them to real web routes, or null when
  // there's nothing safe to open (the card then renders untappable).
  const openCta = (url: string | null) => {
    const target = announcementTarget(url);
    if (!target) return;
    if ('service' in target) onSelectService(target.service);
    else if (target.href.startsWith('/')) router.push(target.href);
    else window.open(target.href, '_blank', 'noopener,noreferrer');
  };

  // Nothing to show → render nothing (no empty chrome).
  if (!lastRide && promos.length === 0 && announcements.length === 0
      && places.length === 0) return null;
  const lastDropoff = shownAddress(lastRide?.dropoff_address);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginTop: '1.75rem' }}>
      {/* ── Re-book last ride ── */}
      {lastRide && (
        <section>
          <p style={sectionLabel}>{t('home.dashboard_last_ride', { defaultValue: 'Tu último viaje' })}</p>
          <button
            type="button"
            onClick={() => onRebook({
              // TG-126 review round 1: the text of a past ride is its address, not
              // a name; the shown fallback ("Punto en el mapa") is never sent.
              label: usableStoredAddress(lastRide.dropoff_address, { latitude: lastRide.dropoff_lat as number, longitude: lastRide.dropoff_lng as number }),
              // TG-105: a ride of before may carry a Plus code; send what the server resolves.
              address: usableStoredAddress(lastRide.dropoff_address, { latitude: lastRide.dropoff_lat as number, longitude: lastRide.dropoff_lng as number }),
              // dropoff_location on the raw history row is a WKB hex string —
              // the numeric trigger-synced columns are the real coords.
              latitude: lastRide.dropoff_lat as number,
              longitude: lastRide.dropoff_lng as number,
            })}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.75rem', width: '100%',
              padding: '0.9rem 1rem', borderRadius: '0.85rem', textAlign: 'left',
              background: 'var(--bg-card)', border: '1px solid var(--border-light)', cursor: 'pointer',
            }}
          >
            <span style={{ fontSize: '1.2rem' }}>🔁</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {lastDropoff}
              </span>
              <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-tertiary)' }}>
                {t('home.dashboard_rebook', { defaultValue: 'Pedir de nuevo' })}
              </span>
            </span>
            <span style={{ color: 'var(--primary-text)', fontWeight: 700 }}>→</span>
          </button>
        </section>
      )}

      {/* ── Partner places ──
          Above promos, matching the mobile home where the carousel was moved
          above Promos "where the deal is worth something". */}
      {places.length > 0 && (
        <section>
          <p style={sectionLabel}>{t('home.dashboard_partner_places', { defaultValue: 'Lugares con descuento' })}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {places.map((p) => (
              <button
                key={p.id}
                type="button"
                // NOT a link to /book?lat=…&lng=…: that page reads no query
                // params at all (verified — no useSearchParams anywhere under
                // app/book), so those would be silently dropped and the card
                // would do nothing. onRebook is the real prefill API this
                // component already receives, and it scrolls back to the form.
                onClick={() => onRebook({
                  label: p.name,
                  address: p.address ?? p.name,
                  latitude: p.latitude,
                  longitude: p.longitude,
                })}
                style={{
                  border: '1px solid var(--border-light)', borderRadius: '0.85rem', overflow: 'hidden',
                  background: 'var(--bg-card)', color: 'inherit', display: 'block',
                  textAlign: 'left', width: '100%', padding: 0, cursor: 'pointer',
                }}
              >
                {p.photo_url && (
                  <img src={p.photo_url} alt="" style={{ width: '100%', height: 130, objectFit: 'cover', display: 'block' }} />
                )}
                <div style={{ padding: '0.75rem 0.9rem' }}>
                  <span style={{
                    display: 'inline-block', background: 'var(--primary)', color: 'var(--on-primary)',
                    borderRadius: 999, padding: '3px 9px', fontSize: '0.62rem', fontWeight: 700,
                    letterSpacing: '0.06em', textTransform: 'uppercase',
                  }}>
                    {t('home.partner_discount_badge', {
                      pct: Math.round(p.discount_percent),
                    })}
                  </span>
                  <strong style={{ display: 'block', fontSize: '0.95rem', marginTop: '0.45rem', color: 'var(--text-primary)' }}>
                    {p.name}
                  </strong>
                  {p.tagline && (
                    <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.4 }}>
                      {p.tagline}
                    </span>
                  )}
                  <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-tertiary)', marginTop: '0.35rem' }}>
                    {/* Havana is walkable: "0.0 km" for a shop 80 m away reads
                        as broken, so sub-kilometre distances stay in metres. */}
                    {p.distance_m < 1000
                      ? `${Math.round(p.distance_m)} m`
                      : `${(p.distance_m / 1000).toFixed(1)} km`}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ── Active promos ── */}
      {promos.length > 0 && (
        <section>
          <p style={sectionLabel}>{t('home.dashboard_promos', { defaultValue: 'Promociones' })}</p>
          <div style={{ display: 'flex', gap: '0.6rem', overflowX: 'auto', paddingBottom: '0.25rem' }}>
            {promos.map((p) => {
              // Marketing copy (title_es) wins when the admin filled it.
              // discount_fixed_cup is WHOLE CUP (validate_promo_code applies it
              // raw against CUP fares) — dividing by 100 showed "10 CUP" for the
              // live $1000 promo. Mirror of the PASS#3 mobile fix.
              const headline = p.title_es
                || (p.discount_percent
                  ? `${p.discount_percent}% OFF`
                  : p.discount_fixed_cup
                    ? `${p.discount_fixed_cup} CUP`
                    : '🎁');
              const expiry = p.valid_until
                ? new Date(p.valid_until).toLocaleDateString('es', { day: 'numeric', month: 'short', timeZone: cubaTimeZone(p.valid_until) })
                : null;
              return (
                <button
                  key={p.id}
                  type="button"
                  // Prefill the booking promo field (this dashboard renders on
                  // /book, right below the form). Was wrongly routing to
                  // /profile/referral — same class of bug the mobile home fixed.
                  onClick={() => onApplyPromo(p.code)}
                  aria-label={t('home.dashboard_promo_aria', { code: p.code, headline })}
                  style={{
                    flex: '0 0 auto', width: 200, textAlign: 'left', cursor: 'pointer',
                    padding: '0.85rem', borderRadius: '0.85rem',
                    background: 'var(--bg-card)', border: '1px solid var(--primary)',
                  }}
                >
                  <span style={{ display: 'block', fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-tertiary)', letterSpacing: '0.04em', marginBottom: 4 }}>
                    🏷️ {p.code}
                  </span>
                  <span style={{ display: 'block', fontSize: '1.25rem', fontWeight: 800, color: 'var(--primary-text)' }}>
                    {headline}
                  </span>
                  {expiry && (
                    <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-tertiary)', marginTop: 2 }}>
                      {t('home.dashboard_promo_until', { expiry })}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Announcements / campañas ── */}
      {announcements.length > 0 && (
        <section>
          <p style={sectionLabel}>{t('home.dashboard_news', { defaultValue: 'Novedades' })}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {announcements.map((a) => {
              const tappable = !!announcementTarget(a.cta_url);
              return (
                <div
                  key={a.id}
                  onClick={tappable ? () => openCta(a.cta_url) : undefined}
                  role={tappable ? 'button' : undefined}
                  style={{
                    borderRadius: '0.85rem', overflow: 'hidden',
                    background: 'var(--bg-card)', border: '1px solid var(--border-light)',
                    cursor: tappable ? 'pointer' : 'default',
                  }}
                >
                  {a.image_url && (
                    <img src={a.image_url} alt="" style={{ width: '100%', height: 120, objectFit: 'cover', display: 'block' }} />
                  )}
                  <div style={{ padding: '0.85rem 1rem' }}>
                    <p style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-primary)' }}>{a.title_es}</p>
                    {a.body_es && (
                      <p style={{ margin: '0.25rem 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{a.body_es}</p>
                    )}
                    {a.cta_label_es && tappable && (
                      <span style={{ display: 'inline-block', marginTop: '0.6rem', fontSize: '0.8rem', fontWeight: 700, color: 'var(--primary-text)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                        {a.cta_label_es} →
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
