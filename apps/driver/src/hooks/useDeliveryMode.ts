import { useCallback, useState } from 'react';
import Toast from 'react-native-toast-message';
import { driverService, AppError } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage, isDeliveryForCargoOnly } from '@tricigo/utils';
import type { Vehicle } from '@tricigo/types';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

/**
 * What the home shows about the driver's work (TG-4):
 * - 'rides': his vehicle does not accept cargo, so he only gets rides;
 * - 'both' / 'deliveries': the two sides of the switch;
 * - 'bicycle': always deliveries, nothing to choose.
 */
export type DeliveryMode = 'rides' | 'both' | 'deliveries' | 'bicycle';

export function deliveryModeOf(
  cargoOnly: boolean | undefined,
  vehicle: Pick<Vehicle, 'type' | 'accepts_cargo'> | null,
): DeliveryMode | null {
  // Undefined: the migration is not applied yet. No vehicle: not read yet.
  if (cargoOnly === undefined || !vehicle) return null;
  if (vehicle.type === 'bicicleta') return 'bicycle';
  if (!vehicle.accepts_cargo) return 'rides';
  return cargoOnly ? 'deliveries' : 'both';
}

export function useDeliveryMode() {
  const { t } = useTranslation('driver');
  const profileId = useDriverStore((s) => s.profile?.id);
  const cargoOnly = useDriverStore((s) => s.profile?.cargo_only);
  const [vehicle, setVehicle] = useState<{ driverId: string; row: Vehicle | null } | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(() => {
    if (!profileId) return;
    driverService
      .getVehicle(profileId)
      .then((row) => setVehicle({ driverId: profileId, row }))
      .catch(() => { /* offline: keep what is on screen, retry on focus */ });
  }, [profileId]);
  useRefreshOnFocus(refresh);

  const setDeliveriesOnly = useCallback(
    async (on: boolean) => {
      if (!profileId) return;
      setSaving(true);
      try {
        await driverService.setCargoOnly(on);
        // Another account may have signed in while the request was out.
        const { profile, setProfile } = useDriverStore.getState();
        if (profile?.id !== profileId) return;
        setProfile({ ...profile, cargo_only: on });
        if (on) {
          // The server took these offers back.
          const { incomingRequests, removeRequest } = useDriverRideStore.getState();
          incomingRequests.filter((ride) => !isDeliveryForCargoOnly(ride)).forEach((ride) => removeRequest(ride.id));
        }
      } catch (err) {
        const code = err instanceof AppError ? err.code : null;
        Toast.show({
          type: 'error',
          text1: t('home.delivery_mode_error'),
          text2:
            code === 'cargo_only_requires_cargo'
              ? t('home.delivery_mode_needs_cargo')
              : code === 'busy'
                ? t('home.delivery_mode_busy')
                : getErrorMessage(err),
        });
        if (code === 'cargo_only_requires_cargo') refresh();
      } finally {
        setSaving(false);
      }
    },
    [profileId, refresh, t],
  );

  const row = vehicle && vehicle.driverId === profileId ? vehicle.row : null;
  return { mode: deliveryModeOf(cargoOnly, row), saving, setDeliveriesOnly };
}
