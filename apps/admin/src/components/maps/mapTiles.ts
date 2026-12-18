// The panel's Leaflet maps draw OpenStreetMap's standard tiles. The admin has
// no map provider key (see AdminAddressSearch.tsx), so there is no dark tile
// set to switch to: in dark mode globals.css inverts this layer only (TG-155).
// Markers, routes and popups live in other panes and keep their colors.
export const MAP_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const MAP_TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
export const MAP_TILE_CLASS = 'panel-map-tiles';
