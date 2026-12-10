import { useState, useEffect, useMemo } from 'react';
import { deliveryService } from '@tricigo/api';
import { deliveryVehicleOptions, type PackageSpecs, type VehicleCargoCapabilities } from '@tricigo/utils';

/**
 * Fetch aggregated cargo capabilities by vehicle type
 * and check compatibility against the client's package specs.
 *
 * Until the capabilities arrive, and if reading them fails, every vehicle
 * stays selectable (deliveryVehicleOptions with null caps): dispatch still
 * filters on the server, and before this one failed read greyed out all four
 * for the rest of the session.
 */
export function useDeliveryVehicles(packageSpecs: PackageSpecs, includeBicycle: boolean) {
  const [vehicleCaps, setVehicleCaps] = useState<VehicleCargoCapabilities[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    async function fetchCaps() {
      try {
        // Per-type capabilities from get_cargo_vehicle_caps (00644): riders no
        // longer read other drivers' vehicles, and the function returns no
        // plate, photo or driver id.
        const caps = await deliveryService.getCargoVehicleCaps();
        if (!mounted) return;
        setVehicleCaps(caps);
        setError(null);
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Error fetching vehicle capabilities');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    fetchCaps();
    return () => { mounted = false; };
  }, []);

  const options = useMemo(
    () => deliveryVehicleOptions(vehicleCaps, packageSpecs, { includeBicycle }),
    [vehicleCaps, packageSpecs, includeBicycle],
  );

  return { options, loading, error };
}
