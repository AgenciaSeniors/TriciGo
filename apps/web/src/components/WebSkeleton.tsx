'use client';

import { useTranslation } from '@tricigo/i18n/web';

export function WebSkeleton({ width = '100%', height = '1rem', rounded = '0.5rem' }: {
  width?: string; height?: string; rounded?: string;
}) {
  return (
    <div aria-hidden="true" style={{
      width, height, borderRadius: rounded,
      background: 'linear-gradient(90deg, var(--border-light) 25%, var(--bg-hover) 50%, var(--border-light) 75%)',
      backgroundSize: '200% 100%',
      animation: 'shimmer 1.5s ease-in-out infinite',
    }} />
  );
}

export function WebSkeletonCard({ status }: { status?: string }) {
  return (
    <div style={{
      padding: '1rem',
      borderRadius: 'var(--radius-md)',
      border: '1px solid var(--border-light)',
      marginBottom: '0.75rem',
      background: 'var(--bg-card)',
    }}>
      {status ? (
        <div role="status" style={{
          display: 'flex', alignItems: 'center', gap: 'var(--space-sm)',
          fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--text-secondary)',
          lineHeight: 1.4, overflowWrap: 'anywhere',
        }}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
            style={{ color: 'var(--primary-text)', flexShrink: 0 }}>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
          {status}
        </div>
      ) : <WebSkeleton width="60%" height="1rem" />}
      <div style={{ marginTop: '0.5rem' }}><WebSkeleton width="90%" height="0.75rem" /></div>
      <div style={{ marginTop: '0.5rem' }}><WebSkeleton width="40%" height="0.75rem" /></div>
    </div>
  );
}

export function WebSkeletonList({ count = 3 }: { count?: number }) {
  const { t } = useTranslation('common');
  // One readable status for the whole list, even when motion is disabled.
  return <>{Array.from({ length: count }, (_, i) => (
    <WebSkeletonCard key={i} status={i === 0 ? t('loading') : undefined} />
  ))}</>;
}
