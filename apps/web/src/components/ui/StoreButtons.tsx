import { APP_STORE_CLIENT, PLAY_STORE_CLIENT } from '@/lib/storeLinks';

// Passenger download CTA on server-rendered service, city and province pages.
// Centered in their closing cards; `align="start"` under a paragraph.
export function StoreButtons({ align = 'center' }: { align?: 'center' | 'start' }) {
  const common = {
    padding: '0.75rem 1.4rem',
    borderRadius: '0.75rem',
    fontSize: '0.9rem',
    fontWeight: 700,
    textDecoration: 'none',
  };
  return (
    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: align === 'start' ? 'flex-start' : 'center', flexWrap: 'wrap' }}>
      <a
        href={PLAY_STORE_CLIENT}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="TriciGo · Google Play"
        style={{ ...common, background: 'var(--primary)', color: 'var(--on-primary)' }}
      >
        Google Play
      </a>
      <a
        href={APP_STORE_CLIENT}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="TriciGo · App Store"
        style={{ ...common, background: 'transparent', color: 'var(--primary-text)', border: '1px solid var(--primary)' }}
      >
        App Store
      </a>
    </div>
  );
}
