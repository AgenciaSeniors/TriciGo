import { fleetRequestCases } from '@tricigo/screen-test/fleetRequest';
import { useAuthStore } from '@/stores/auth.store';
import AddFleetDriverScreen from '../../../app/profile/add-fleet-driver';
import EditFleetScreen from '../../../app/profile/edit-fleet';
import FleetScreen from '../../../app/profile/fleet';

fleetRequestCases({ Screen: FleetScreen, AddDriver: AddFleetDriverScreen, EditFleet: EditFleetScreen }, (user) => {
  useAuthStore.setState({ user: user as never });
});
