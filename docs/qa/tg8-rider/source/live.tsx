// The live page: the ride's own map component (RideMapView) with a ride in it, to zoom and drag.
import { createElement, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { RideMapView } from '@/components/RideMapView';
import { themeStore } from '@/stores/theme.store';
import { NEARBY, rideOf, sceneOf, type State } from './states';

const STATES: Array<[State, string]> = [
  ['search', 'Buscando'], ['accepted', 'Aceptado'], ['way', 'En camino'], ['arrived', 'Llegó'], ['trip', 'En viaje'], ['destination', 'En el destino'], ['detail', 'Terminado'],
];
const VEHICLES = [['triciclo', 'Triciclo'], ['moto', 'Moto'], ['moto_deportiva', 'Moto Deportiva'], ['auto', 'Auto'], ['confort', 'Confort'], ['mensajeria', 'Mensajería'], ['bicicleta', 'Bicicleta']];

function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: string[][]; value: T; onChange: (v: T) => void }) {
  return createElement('div', { className: 'choice', role: 'group', 'aria-label': label },
    createElement('span', null, label),
    options.map(([id, text]) => createElement('button', { key: id, 'aria-pressed': id === value, onClick: () => onChange(id as T) }, text)));
}

function Live() {
  const [state, setState] = useState<State>('way');
  const [theme, setTheme] = useState<MapThemeName>('light');
  const [vehicle, setVehicle] = useState('triciclo');
  const props = useMemo(() => {
    const ride = rideOf(state);
    const { driver, trip, approach, rest, eta } = sceneOf(state);
    return {
      pickupLocation: ride.pickup_location, dropoffLocation: ride.dropoff_location, rideStatus: ride.status,
      driverLocation: driver && { latitude: driver.latitude, longitude: driver.longitude }, driverHeading: driver?.heading,
      routeCoordinates: rest ?? trip, driverToPickupRoute: approach, driverEtaMinutes: approach ? eta : null,
      nearbyVehicles: state === 'search' ? NEARBY : undefined,
      height: state === 'search' ? 150 : state === 'detail' ? 180 : 320,
      cornerOverlay: state === 'search' || state === 'detail' ? undefined : { top: 12, right: 12, width: 56, height: 56 },
    };
  }, [state]);
  const sos = props.cornerOverlay;
  return createElement('div', null,
    createElement(Choice<State>, { label: 'Estado', options: STATES, value: state, onChange: setState }),
    createElement(Choice<MapThemeName>, { label: 'Tema', options: [['light', 'Claro'], ['dark', 'Oscuro']], value: theme, onChange: (t) => { themeStore.setState({ resolvedScheme: t } as never); setTheme(t); } }),
    createElement(Choice<string>, { label: 'Vehículo', options: VEHICLES, value: vehicle, onChange: setVehicle }),
    createElement('div', { className: 'phone', style: { background: MAP_THEME[theme].base.land } },
      createElement(RideMapView, { ...props, key: `${state}-${theme}`, vehicleType: vehicle } as never),
      sos && createElement('div', { className: 'sos', style: { top: sos.top, right: sos.right, width: sos.width, height: sos.height } }, 'SOS')));
}

createRoot(document.getElementById('live')!).render(createElement(Live));
