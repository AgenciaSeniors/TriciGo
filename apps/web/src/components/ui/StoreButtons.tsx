import { APP_STORE_CLIENT, APP_STORE_DRIVER, PLAY_STORE_CLIENT, PLAY_STORE_DRIVER } from '@/lib/storeLinks';

function GooglePlayIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M3.609 1.814L13.792 12 3.61 22.186a.996.996 0 01-.61-.92V2.734a1 1 0 01.609-.92zm10.89 10.893l2.302 2.302-10.937 6.333 8.635-8.635zm3.199-3.199l2.807 1.626a1 1 0 010 1.732l-2.807 1.626L15.206 12l2.492-2.492zM5.864 2.658L16.8 8.99l-2.302 2.302-8.634-8.634z" />
    </svg>
  );
}

function AppStoreIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
    </svg>
  );
}

type StoreButtonsProps =
  | { variant?: 'home' | 'home-white' }
  | { variant: 'driver'; playLabel: string; appStoreLabel: string };

const homeClasses = {
  home: 'btn-store',
  'home-white': 'btn-store btn-store--white',
  driver: 'bento-btn bento-btn--white',
};

const landingStyle = {
  padding: '0.75rem 1.4rem',
  borderRadius: '0.75rem',
  fontSize: '0.9rem',
  fontWeight: 700,
  textDecoration: 'none',
};

const playStyle = { ...landingStyle, background: 'var(--primary)', color: 'var(--on-primary)' };
const appStoreStyle = {
  ...landingStyle,
  background: 'transparent',
  color: 'var(--primary-text)',
  border: '1px solid var(--primary)',
};

// Service and location pages use the default layout. Home already has a flex
// container at each placement, including the driver's third, informational link.
export function StoreButtons(props: StoreButtonsProps) {
  const driver = props.variant === 'driver';
  const className = props.variant && homeClasses[props.variant];
  const playLabel = driver ? props.playLabel : undefined;
  const appStoreLabel = driver ? props.appStoreLabel : undefined;
  const links = (
    <>
      <a
        href={driver ? PLAY_STORE_DRIVER : PLAY_STORE_CLIENT}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        aria-label={props.variant ? playLabel : 'TriciGo · Google Play'}
        style={props.variant ? undefined : playStyle}
      >
        {props.variant && <><GooglePlayIcon />{' '}</>}Google Play
      </a>
      <a
        href={driver ? APP_STORE_DRIVER : APP_STORE_CLIENT}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        aria-label={props.variant ? appStoreLabel : 'TriciGo · App Store'}
        style={props.variant ? undefined : appStoreStyle}
      >
        {props.variant && <><AppStoreIcon />{' '}</>}App Store
      </a>
    </>
  );

  if (props.variant) return links;
  return (
    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
      {links}
    </div>
  );
}
