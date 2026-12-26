'use client';

// Authenticated rider "home" content shown below the booking form on /book,
// parity with the mobile NativeHomeScreen (IdleView) which stacks the booking
// entry + dashboard sections on one screen. Ports the three real rider
// features the web was missing: re-book last ride, active promos, and
// admin announcements. Cosmetic mobile-home chrome (weather, online-driver
// count, inline blog) is intentionally deferred.

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { rideService, announcementService, promotionService, partnerPlaceService, type ActivePromotion } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { Ride, PartnerPlace } from '@tricigo/types';
import { announcementCtaWebHref, cubaTimeZone, formatCUP, usableStoredAddress } from '@tricigo/utils';
import type { LocationPreset } from '@tricigo/utils';
import { useShownAddress } from '@/lib/useShownAddress';
import './home-dash.css';

/** getRideHistoryFiltered returns the raw rides row: the geography columns
 *  (dropoff_location) arrive as opaque WKB hex STRINGS, not {lat,lng} —
 *  the usable coords live in the trigger-synced dropoff_lat/dropoff_lng
 *  numeric columns (same source getRideWithDriver normalizes from). */
type RawHistoryRide = Ride & { dropoff_lat?: number | null; dropoff_lng?: number | null };

type Announcement = Awaited<ReturnType<typeof announcementService.getActive>>[number];

/** The last day of a promotion on Cuba's calendar, or null when the date cannot be read (Intl throws on one). */
function lastDay(iso: string | null | undefined, language: string): string | null {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', timeZone: cubaTimeZone(d) }).format(d);
}

/**
 * Where an announcement leads from /book, the page this renders on: a service
 * to select in the form, another page, or nowhere (a plain "/book" is here).
 * cta_url stores MOBILE Expo Router paths ('/(tabs)'-style): pushed raw they
 * 404 on Next, so announcementCtaWebHref turns them into web routes, or null.
 */
function announcementTarget(url: string | null): { service: string } | { href: string } | null {
  const href = announcementCtaWebHref(url);
  if (!href) return null;
  const [path, query] = href.split('?');
  if (path !== '/book') return { href };
  const service = new URLSearchParams(query ?? '').get('service');
  return service ? { service } : null;
}

/** An announcement as what it is: a link, a button that picks a service, or a card with nothing to open. */
function AnnouncementCard({ url, onSelectService, children }: { url: string | null; onSelectService: (service: string) => void; children: ReactNode }) {
  const target = announcementTarget(url);
  if (!target) return <div className="home-card">{children}</div>;
  if ('service' in target) {
    return <button type="button" className="home-card" onClick={() => onSelectService(target.service)}>{children}</button>;
  }
  return target.href.startsWith('/')
    ? <Link className="home-card" href={target.href}>{children}</Link>
    : <a className="home-card" href={target.href} target="_blank" rel="noopener noreferrer">{children}</a>;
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
  const { t, i18n } = useTranslation('web');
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

  // Nothing to show → render nothing (no empty chrome).
  if (!lastRide && promos.length === 0 && announcements.length === 0
      && places.length === 0) return null;
  const lastDropoff = shownAddress(lastRide?.dropoff_address);

  return (
    <div className="home-dash">
      {/* ── Re-book last ride ── */}
      {lastRide && (
        <section>
          <h2>{t('home.dashboard_last_ride', { defaultValue: 'Tu último viaje' })}</h2>
          <button
            type="button"
            className="home-card home-again"
            onClick={() => onRebook({
              // TG-126 review round 1: the text of a past ride is its address, not
              // a name; the shown fallback ("Punto en el mapa") is never sent.
              label: usableStoredAddress(lastRide.dropoff_address, { latitude: lastRide.dropoff_lat as number, longitude: lastRide.dropoff_lng as number }),
              // TG-105: a ride of before may carry a Plus code; send what the server resolves.
              address: usableStoredAddress(lastRide.dropoff_address, { latitude: lastRide.dropoff_lat as number, longitude: lastRide.dropoff_lng as number }),
              // dropoff_location on the raw history row is a WKB hex string:
              // the numeric trigger-synced columns are the real coords.
              latitude: lastRide.dropoff_lat as number,
              longitude: lastRide.dropoff_lng as number,
            })}
          >
            <span className="home-card-body">
              <span>
                <span className="home-card-title" style={{ display: 'block' }}>{lastDropoff}</span>
                <span className="home-card-action" style={{ display: 'block' }}>{t('home.dashboard_rebook', { defaultValue: 'Pedir de nuevo' })}</span>
              </span>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </span>
          </button>
        </section>
      )}

      {/* ── Partner places ──
          Above promos, matching the mobile home where the carousel was moved
          above Promos "where the deal is worth something". */}
      {places.length > 0 && (
        <section>
          <h2>{t('home.dashboard_partner_places', { defaultValue: 'Lugares con descuento' })}</h2>
          <div className="home-list">
            {places.map((p) => (
              <button
                key={p.id}
                type="button"
                className="home-card"
                // NOT a link to /book?lat=…&lng=…: that page reads no query
                // params at all, so the card would do nothing. onRebook is the
                // real prefill API, and it scrolls back to the form.
                onClick={() => onRebook({
                  label: p.name,
                  address: p.address ?? p.name,
                  latitude: p.latitude,
                  longitude: p.longitude,
                })}
              >
                {p.photo_url && <img src={p.photo_url} alt="" />}
                <span className="home-card-body">
                  <span className="home-card-title">{p.name}</span>
                  {p.tagline && <span className="home-card-text">{p.tagline}</span>}
                  <span className="home-card-text">
                    {/* Havana is walkable: "0.0 km" for a shop 80 m away reads
                        as broken, so sub-kilometre distances stay in metres. */}
                    {p.distance_m < 1000
                      ? `${Math.round(p.distance_m)} m`
                      : `${(p.distance_m / 1000).toFixed(1)} km`}
                  </span>
                  <span className="home-card-action">
                    {t('home.partner_discount_badge', { pct: Math.round(p.discount_percent) })}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ── Active promos ── */}
      {promos.length > 0 && (
        <section>
          <h2>{t('home.dashboard_promos', { defaultValue: 'Promociones' })}</h2>
          <div className="home-promos">
            {promos.map((p) => {
              // Marketing copy (title_es) wins when the admin filled it.
              // discount_fixed_cup is WHOLE CUP (validate_promo_code applies it
              // raw against CUP fares): dividing by 100 showed "10 CUP" for the
              // live 1000 CUP promo.
              const headline = p.title_es
                || (p.discount_percent
                  ? t('home.dashboard_promo_off', { amount: `${p.discount_percent}%` })
                  : p.discount_fixed_cup
                    ? t('home.dashboard_promo_off', { amount: formatCUP(p.discount_fixed_cup) })
                    : p.code);
              const until = lastDay(p.valid_until, i18n.language);
              return (
                <button
                  key={p.id}
                  type="button"
                  className="home-card"
                  // Prefill the booking promo field: this dashboard renders on
                  // /book, right below the form.
                  onClick={() => onApplyPromo(p.code)}
                >
                  <span className="home-card-body">
                    <span className="home-card-title">{headline}</span>
                    {until && <span className="home-card-text">{t('home.dashboard_promo_until', { expiry: until })}</span>}
                    <span className="home-card-action">{t('home.dashboard_promo_use', { code: p.code })}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Announcements / campañas ── */}
      {announcements.length > 0 && (
        <section>
          <h2>{t('home.dashboard_news', { defaultValue: 'Novedades' })}</h2>
          <div className="home-list">
            {announcements.map((a) => (
              <AnnouncementCard key={a.id} url={a.cta_url} onSelectService={onSelectService}>
                {a.image_url && <img src={a.image_url} alt="" />}
                <span className="home-card-body">
                  <span className="home-card-title">{a.title_es}</span>
                  {a.body_es && <span className="home-card-text">{a.body_es}</span>}
                  {a.cta_label_es && announcementTarget(a.cta_url) && <span className="home-card-action">{a.cta_label_es}</span>}
                </span>
              </AnnouncementCard>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
