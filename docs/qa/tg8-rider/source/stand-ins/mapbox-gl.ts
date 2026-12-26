// The page loads mapbox-gl by itself, from Mapbox.
export default (globalThis as never as { mapboxgl: unknown }).mapboxgl;
