import { WebSkeleton } from '@/components/WebSkeleton';

// Only shown when the server had no document and the browser is still reading it.
export function LegalPageLoading({ title, message }: { title: string; message: string }) {
  return (
    <main style={{ maxWidth: 800, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <h1 style={{ fontSize: 'clamp(1.25rem, 12vw, 2rem)', fontWeight: 800, lineHeight: 1.2 }}>
        {title}
      </h1>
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
