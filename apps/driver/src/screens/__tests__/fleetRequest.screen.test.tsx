import { fleetRequestCases } from '@tricigo/screen-test/fleetRequest';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import AddFleetDriverScreen from '../../../app/profile/add-fleet-driver';
import EditFleetScreen from '../../../app/profile/edit-fleet';
import CorporateScreen from '../../../app/profile/corporate';

fleetRequestCases({ Screen: CorporateScreen, AddDriver: AddFleetDriverScreen, EditFleet: EditFleetScreen }, (user) => {
  useAuthStore.setState({ user: user as never });
  useDriverStore.setState({ profile: { id: 'drv-1', user_id: user.id } as never });
});
