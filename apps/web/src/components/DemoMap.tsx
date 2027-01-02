import { useTranslation } from '@tricigo/i18n/web';
import { useId } from 'react';
import { MAP_ROUTE } from '@tricigo/utils/mapBrand';
import { DestinationPin } from './ServiceRoute';
import { MapThemeStyle } from './MapThemeStyle';
import styles from './street.module.css';

// Schematic streets for the public example. No tiles, location or live driver data.
const approach = 'M94 300H233Q249 300 249 284V190Q249 174 265 174H452';
const preview = 'M452 174H532Q548 174 548 158V122';

export function DemoMap({ src, coast }: { coast: boolean; src: string }) {
  const { t } = useTranslation('web');
  const blocks = useId();
  const remaining = useId();
  return (
    <>
      <MapThemeStyle />
      <svg className={styles.map} viewBox="-150 -52 930 465" aria-hidden="true" focusable="false">
        <defs>
          <pattern id={blocks} x="9" y="48" width="120" height="126" patternUnits="userSpaceOnUse">
            <rect width="120" height="126" fill="var(--map-land)" />
            <path d="M0 0H120V126H0ZM0 67H120M74 0V67M41 67V126" fill="none" stroke="var(--map-street)" strokeWidth="5" />
            <path d="M8 8h58v27H42v24H8zM80 8h32v51H80zM8 74h26v44H8zm41 0h63v44H84V95H49z" fill="var(--map-building)" />
          </pattern>
          <mask id={remaining} maskUnits="userSpaceOnUse" x="0" y="0" width="640" height="400">
            <path className={styles.remaining} d={approach} pathLength="100" fill="none" stroke="white" strokeWidth="24" />
          </mask>
        </defs>
        <g transform="rotate(-8 320 200)">
          <rect x="-220" y="-140" width="1060" height="610" fill={`url(#${blocks})`} />
          <path fill="var(--map-water)" d="M-90 48L202 25Q320 12 427-65L498-90H-90Z" />
          <path fill="var(--map-park)" d="M258 56H437V164H258zM-40 311H119V415H-40z" />
          <g stroke="var(--map-street)" fill="none" strokeWidth="4">
            <path d="M258 56L437 164M258 164L437 56M347 56V164M258 110H437" />
            <circle cx="347" cy="110" r="26" />
          </g>
          <g fill="none" stroke="var(--map-arterial)" strokeWidth="13">
            <path d="M-90 76L208 44Q330 31 451-60M-90 174H730M-90 300H730M249 480V36M452-90V490M548-90V490M-30 449L204 300M452 174L706 423" />
          </g>
          <g fill="var(--map-secondary)" fontSize="16" fontWeight="500" textAnchor="middle" paintOrder="stroke" stroke="var(--map-land)" strokeWidth="4">
            <text x="125" y="97" transform="rotate(-6 125 97)">{t('home.demo_malecon')}</text>
            <text x="124" y="194">{t('home.demo_san_lazaro')}</text>
            <text x="345" y="321">{t('home.demo_neptuno')}</text>
            <text transform="translate(473 285) rotate(-90)">{t('home.demo_prado')}</text>
            <text x="343" y="357" fontSize="19" letterSpacing="3">{t('home.demo_district')}</text>
          </g>
          <g fill="none" strokeLinejoin="round">
            <path d={coast ? "M452 174V46" : preview} stroke="var(--map-route-casing)" strokeWidth={MAP_ROUTE.preview.casing} />
            <path d={coast ? "M452 174V46" : preview} stroke="var(--map-route-center)" strokeWidth={MAP_ROUTE.preview.width} />
            <g mask={`url(#${remaining})`}>
              <path d={approach} stroke="var(--map-route-casing)" strokeWidth={MAP_ROUTE.approach.casing} />
              <path d={approach} stroke="var(--map-route-center)" strokeWidth={MAP_ROUTE.approach.width} strokeDasharray={MAP_ROUTE.approach.dash?.join(' ')} />
            </g>
          </g>
          <circle cx="452" cy="174" r="21" fill="var(--map-pickup-disc)" stroke="var(--map-pickup-rim)" strokeWidth="5" />
          <circle cx="452" cy="174" r="8" fill="var(--map-pickup-dot)" />
          <g transform={coast ? "translate(452 46) rotate(8)" : "translate(548 122) rotate(8)"}><DestinationPin /></g>
          <g data-journey="" className={styles.ride}>
            <circle r="49" fill="var(--map-halo-color)" opacity="var(--map-halo-opacity)" />
            <image href={src} x="-34" y="-34" width="68" height="68" />
          </g>
        </g>
      </svg>
    </>
  );
}
