import { Redirect } from 'expo-router';

/**
 * 00729: a driver can have several vehicles, so "Mi vehículo" became
 * "Mis vehículos". This route stays for links and notifications that still
 * point here.
 */
export default function VehicleScreen() {
  return <Redirect href="/profile/vehicles" />;
}
