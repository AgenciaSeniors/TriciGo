'use client';

import { useState } from 'react';

// "Compartir" at the end of a blog post (TG-128, I15). Opens the phone's share
// sheet when the browser has one (Web Share API) and copies the link when it
// does not. The blog is Spanish only, like the rest of its pages.

type ShareState = 'idle' | 'pending' | 'copied' | 'failed';

export function BlogShareButton({ url, title }: { url: string; title: string }) {
  const [state, setState] = useState<ShareState>('idle');

  async function share() {
    // A second share while the sheet is open can reject and copy behind it.
    if (state === 'pending') return;
    setState('pending');
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        setState('idle');
        return;
      } catch (error) {
        // The person closed the share sheet: nothing to do.
        if (error instanceof DOMException && error.name === 'AbortError') {
          setState('idle');
          return;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
      <button
        type="button"
        aria-disabled={state === 'pending'}
        onClick={share}
        style={{
          padding: '0.7rem 1.2rem',
          borderRadius: '0.75rem',
          border: '1.5px solid var(--border)',
          background: 'var(--bg-card)',
          color: 'var(--text-primary)',
          fontWeight: 700,
          fontSize: '0.9rem',
          fontFamily: 'inherit',
          cursor: 'pointer',
          // Keep keyboard focus clear of the sticky header and the viewport edge.
          scrollMarginBlockStart: 'min(6rem, 35vh)',
          scrollMarginBlockEnd: '4px',
        }}
      >
        Compartir
      </button>
      <span role="status" style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
        {state === 'copied' && 'Enlace copiado.'}
        {state === 'failed' && `No pudimos copiar el enlace. Cópialo de aquí: ${url}`}
      </span>
    </span>
  );
}
