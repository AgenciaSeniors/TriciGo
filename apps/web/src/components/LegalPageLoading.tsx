import { legalPageStyle, legalTitleStyle } from '@/components/LegalPage';
import { WebSkeleton } from '@/components/WebSkeleton';

// Only shown when the server had no document and the browser is still reading it.
export function LegalPageLoading({ title, message }: { title: string; message: string }) {
  return (
    <main style={legalPageStyle}>
      <h1 style={legalTitleStyle}>{title}</h1>
      <p role="status" style={{ margin: '0.75rem 0 1.5rem', color: 'var(--text-secondary)' }}>
        {message}
      </p>
      <div aria-hidden="true" style={{ display: 'grid', gap: '0.75rem' }}>
        <WebSkeleton />
        <WebSkeleton width="90%" />
        <WebSkeleton width="60%" />
      </div>
    </main>
  );
}
