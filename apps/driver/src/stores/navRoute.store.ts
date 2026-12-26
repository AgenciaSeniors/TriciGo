import { create } from 'zustand';
import type { GeoPoint, TripLeg } from '@tricigo/utils';

/** The route the in-app navigation follows (TG-89): the map behind the sheet draws this one, not its own. */
export interface NavRoute {
  rideId: string;
  leg: TripLeg;
  coordinates: GeoPoint[];
}

export const useNavRouteStore = create<{ route: NavRoute | null; setRoute: (route: NavRoute | null) => void }>()((set) => ({
  route: null,
  setRoute: (route) => set({ route }),
}));
