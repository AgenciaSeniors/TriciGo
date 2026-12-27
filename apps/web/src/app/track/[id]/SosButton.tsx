'use client';

// SOS, always at hand while there is a driver, as in the app: over the map on a phone and at its
// corner on a desktop. It was the last button of the panel, some 1.400 px down.
//
// After the person confirms: the incident is registered, the trusted contacts get an SMS (not on a
// ride for someone else: they are the requester's, who does not travel) and the phone calls 106.
// The call never waits for the network. What happened with the rest is said in the panel and stays
// there: the person comes back to it after the call.

import { useEffect, useRef } from 'react';
import { incidentService, trustedContactService } from '@tricigo/api';
import type { RideWithDriver } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n/web';
import { usablePosition } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';

export interface SosOutcome {
  ok: boolean;
  text: string;
}

interface SosButtonProps {
  /** There is a driver on this ride. An open question stays after that, and answers for the ride it was asked in. */
  available: boolean;
  ride: RideWithDriver;
  userId: string;
  driverLocation: { lat: number; lng: number } | null;
  onOutcome: (outcome: SosOutcome) => void;
}

export function SosButton({ available, ride, userId, driverLocation, onOutcome }: SosButtonProps) {
  const { t } = useTranslation('web');
  const { confirm, dialog, isOpen } = useConfirmDialog();
  const guest = ride.requester_rides_along === false;
  // The question can stay open while the car moves on: the contacts get where it is when the person
  // confirms. When the page loses the position, the last one it had.
  const lastSeen = useRef<{ driverId: string | null; lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (driverLocation) lastSeen.current = { driverId: ride.driver_id, ...driverLocation };
  }, [driverLocation, ride.driver_id]);

  const handleClick = async () => {
    const confirmed = await confirm({
      title: t('track.sos_title'),
      message: guest ? t('guest_ride.sos_body') : t('track.sos_confirm', { defaultValue: 'Vas a llamar al 106 y a avisar por SMS a tus contactos de confianza.' }),
      confirmLabel: t('track.sos_call'),
      destructive: true,
    });
    if (!confirmed) return;

    // The driver's last position, else the pickup, else none: never 0,0 (the SMS then says that the
    // position is not known).
    const pickup = typeof ride.pickup_location === 'object'
      ? usablePosition(ride.pickup_location?.latitude, ride.pickup_location?.longitude)
      : null;
    const seen = lastSeen.current?.driverId === ride.driver_id ? lastSeen.current : driverLocation;
    const at = usablePosition(seen?.lat, seen?.lng) ?? pickup;

    const report = incidentService.createSOSReport({
      ride_id: ride.id,
      reported_by: userId,
      // A users.id. ride.driver_id is the driver's profile: with it the whole insert was refused.
      against_user_id: ride.driver_user_id ?? undefined,
      description: guest
        ? 'SOS activado en la web por quien pidió el viaje para otra persona'
        : 'SOS activado por pasajero (web) durante viaje',
    });
    if (guest) {
      report.then(
        () => onOutcome({ ok: true, text: t('guest_ride.sos_started') }),
        (err) => {
          console.error('[track] SOS report failed:', err);
          onOutcome({ ok: false, text: t('guest_ride.sos_failed') });
        },
      );
    } else {
      // Two notices go out, to the team and to the contacts. Either can fail alone, in any order,
      // and a failed one is never hidden behind the other.
      let contacts: SosOutcome | null = null;
      let reportFailed = false;
      const say = () => onOutcome({
        ok: !!contacts?.ok && !reportFailed,
        text: [contacts?.text, reportFailed && t('track.sos_report_failed')].filter(Boolean).join(' '),
      });
      report.catch((err) => {
        console.error('[track] SOS report failed:', err);
        reportFailed = true;
        say();
      });
      trustedContactService.broadcastEmergency({
        rideId: ride.id,
        latitude: at?.latitude ?? null,
        longitude: at?.longitude ?? null,
        driverName: ride.driver_name ?? null,
        vehiclePlate: ride.vehicle_plate ?? null,
        riderName: null,
      }).then((res) => res.contacts_notified, () => 0).then((count) => {
        contacts = count > 0
          ? { ok: true, text: t('track.sos_contacts_notified', { count }) }
          : { ok: false, text: t('track.sos_contacts_not_reached', { defaultValue: 'No pudimos avisar a tus contactos. Llama al 106.' }) };
        say();
      });
    }
    // Last, and without waiting for any of the above.
    window.location.href = 'tel:106';
  };

  if (!available && !isOpen) return null;
  return (
    <>
      <button
        type="button"
        className="track-sos"
        // The map leaves its place free (lib/map/camera.ts).
        data-covers-map
        aria-label={t('track.sos_button_aria', { defaultValue: 'SOS: llamar a emergencias' })}
        onClick={() => { void handleClick(); }}
      >
        {t('track.sos_button', { defaultValue: 'SOS' })}
      </button>
      {dialog}
    </>
  );
}
