import { useId } from 'react';
import { MAP_ROUTE } from '@tricigo/utils/mapBrand';
import { DROPOFF_PIN_HEAD, DROPOFF_PIN_PATH, DROPOFF_PIN_RIM } from '@/lib/map/dropoffPin';
import { MapThemeStyle } from './MapThemeStyle';
import styles from './street.module.css';

const arrivals: Record<string, [number, number]> = {
  vedado: [583, 40],
  'habana-vieja': [680, 40],
  miramar: [480, 40],
  'playas-del-este': [703, 126],
};

export function DestinationPin() {
  return (
    <g transform="scale(.13) translate(-196 -469)">
      <path d={DROPOFF_PIN_PATH} fill="var(--map-dropoff-glyph)" stroke="var(--map-dropoff-glyph)" strokeWidth={DROPOFF_PIN_RIM} strokeLinejoin="round" />
      <circle cx={DROPOFF_PIN_HEAD.x} cy={DROPOFF_PIN_HEAD.y} r={DROPOFF_PIN_HEAD.r} fill="var(--map-dropoff-glyph)" />
      <path fillRule="evenodd" d={DROPOFF_PIN_PATH} fill="var(--map-dropoff-fill)" />
    </g>
  );
}

// This is a diagram of the service, never an availability or fare map.
export function ServiceRoute({ src, destination }: { src: string; destination: string }) {
  const blockId = useId();
  const [x, y] = arrivals[destination] ?? [680, 40];
  const route = y === 40
    ? 'M78 157H205Q220 157 234 151L418 53Q441 40 459 40H' + x
    : 'M78 157H454Q480 157 480 141Q480 126 496 126H' + x;
  return (
    <div className={styles.route} aria-hidden="true" data-route="airport" data-destination={destination}>
      <MapThemeStyle />
      <svg viewBox="0 -44 760 264" focusable="false">
        <defs>
          <pattern id={blockId} width="130" height="92" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
            <rect width="130" height="92" fill="var(--map-land)" />
            <path fill="var(--map-building)" d="M6 5h59v26H40v12H6zM75 5h48v38H75zM6 53h35v34H6zM51 53h72v34H51z" />
            <path stroke="var(--map-street)" strokeWidth="5" fill="none" d="M0 0H130V92H0ZM0 48H130M70 0V48M46 48V92" />
          </pattern>
        </defs>
        <path fill={`url(#${blockId})`} d="M0-44h760v264H0z" />
          <g transform="translate(64 34) rotate(-20)">
            <path fill="var(--map-park)" d="M-86-60H94V61H-86z" />
            <path d="M-90 7H99" stroke="var(--map-street)" strokeWidth="27" />
            <path d="M-90 7H99" stroke="var(--map-secondary)" strokeWidth="2" strokeDasharray="9 6" />
            <path d="M-31 2L-40-11H-34L-20 0H-5L-21-32H-12L9 0H32Q48 6 32 12H9L-12 44H-21L-5 12H-20L-34 22H-40L-31 10Z" fill="var(--map-label)" />
          </g>

        <path d="M506 126h113v74H506z" fill="var(--map-park)" />
        <path d="M-30 157H805M190 40H805M220-44V220M480-44V220M506 126L619 200M619 126L506 200" fill="none" stroke="var(--map-street)" strokeWidth="6" />
        <g fill="none">
          <path d={route} stroke="var(--map-arterial)" strokeWidth="23" />
          <path d={route} stroke="var(--map-route-casing)" strokeWidth={MAP_ROUTE.active.casing} />
          <path d={route} stroke="var(--map-route-center)" strokeWidth={MAP_ROUTE.active.width} />
        </g>
        <circle cx="78" cy="157" r="21" fill="var(--map-pickup-disc)" stroke="var(--map-pickup-rim)" strokeWidth="5" />
        <circle cx="78" cy="157" r="8" fill="var(--map-pickup-dot)" />
        <g transform={'translate(' + x + ' ' + y + ')'}><DestinationPin /></g>
        <g className={styles.courier} style={{ offsetPath: `path("${route}")`, offsetRotate: 'auto 90deg' }}>
          <circle r="47" fill="var(--map-halo-color)" opacity="var(--map-halo-opacity)" />
          <image href={src} x="-35" y="-35" width="70" height="70" />
        </g>
      </svg>
    </div>
  );
}
