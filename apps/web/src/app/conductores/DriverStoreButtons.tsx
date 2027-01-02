'use client';

// Both stores of the driver app, for the closing call to action of
// /conductores. It used to be one "Empezar ahora" link to Google Play, which
// sent an iPhone to a store it cannot use. The links come from the page's
// constants, so they stay the same as the buttons at the top.

import { useTranslation } from '@tricigo/i18n/web';

const buttonStyle: React.CSSProperties = {
  display: 'inline-block',
  paddingBlock: '0.8rem',
  paddingInline: 'min(5vw, 1.5rem)',
  borderRadius: '0.75rem',
  background: '#fff',
  color: 'var(--primary-on-white)',
  outlineColor: 'var(--on-primary)',
  fontWeight: 700,
  // Each name in one line at 360px.
  fontSize: '0.9rem',
  textAlign: 'center',
  textDecoration: 'none',
};

export function DriverStoreButtons({ playUrl, appStoreUrl }: { playUrl: string; appStoreUrl: string }) {
  const { t } = useTranslation('web');
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.75rem' }}>
      <a href={playUrl} target="_blank" rel="noopener noreferrer" style={buttonStyle}>
        {t('driver_landing.store_play')}
      </a>
      <a href={appStoreUrl} target="_blank" rel="noopener noreferrer" style={buttonStyle}>
        {t('driver_landing.store_apple')}
      </a>
    </div>
  );
}
