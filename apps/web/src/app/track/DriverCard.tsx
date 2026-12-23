'use client';

// Who drives and what to look for on the street, on /track/[id] and on the shared link: the plate is
// the biggest thing after the name. The whole card used to be a link named "Ver perfil del
// conductor", so a screen reader never said the driver's name or the plate.

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';

interface DriverCardProps {
  label: string;
  name: string;
  avatarUrl?: string | null;
  rating?: number | null;
  /** How many rides the driver has made, next to the rating. */
  rides?: number | null;
  /** Color, make and model, as the driver wrote them. */
  vehicle: (string | null | undefined)[];
  plate?: string | null;
  profileHref?: string | null;
  /** The ways to reach the driver. */
  children?: ReactNode;
}

export function DriverCard({ label, name, avatarUrl, rating, rides, vehicle, plate, profileHref, children }: DriverCardProps) {
  const { t } = useTranslation('web');
  // A photo that does not load leaves the initial, not a broken image.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const vehicleText = vehicle.filter(Boolean).join(' ');
  return (
    <section className="track-card" aria-label={label}>
      <p className="track-label">{label}</p>
      <div className="track-driver">
        <div className="track-driver-avatar" aria-hidden="true">
          {avatarUrl && avatarUrl !== brokenUrl
            ? <img src={avatarUrl} alt="" onError={() => setBrokenUrl(avatarUrl)} />
            : name.charAt(0).toUpperCase()}
        </div>
        <div className="track-driver-info">
          <p className="track-driver-name">{name}</p>
          {(!!rating || !!rides || profileHref) && (
            <p className="track-driver-meta">
              {!!rating && (
                <span>
                  <span aria-hidden="true">★ {rating.toFixed(1)}</span>
                  <span className="sr-only">{t('track.driver_rating', { rating: rating.toFixed(1) })}</span>
                </span>
              )}
              {!!rides && <span>{t('ride_detail.driver_rides', { count: rides })}</span>}
              {profileHref && <Link href={profileHref}>{t('track.view_driver_profile', { defaultValue: 'Ver perfil del conductor' })}</Link>}
            </p>
          )}
        </div>
      </div>
      {(plate || vehicleText) && (
        <div className="track-vehicle">
          {plate && (
            <span className="track-plate">
              <span className="sr-only">{t('rider:ride.plate_label')}: </span>
              {plate}
            </span>
          )}
          {vehicleText && <span>{vehicleText}</span>}
        </div>
      )}
      {children}
    </section>
  );
}
