import { fleetRequestCases } from '@tricigo/screen-test/fleetRequest';
import { useAuthStore } from '@/stores/auth.store';
import FleetScreen from '../../../app/profile/fleet';

fleetRequestCases(FleetScreen, (user) => {
  useAuthStore.setState({ user: user as never });
});
