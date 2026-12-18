'use client';

import { useState } from 'react';

// "Compartir" at the end of a blog post (TG-128, I15). Opens the phone's share
// sheet when the browser has one (Web Share API) and copies the link when it
// does not. The blog is Spanish only, like the rest of its pages.

type ShareState = 'idle' | 'copied' | 'failed';

export function BlogShareButton({ url, title }: { url: string; title: string }) {
  const [state, setState] = useState<ShareState>('idle');

  async function share() {
    // A new attempt starts clean: an error of the one before is no longer true.
    setState('idle');
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        // The person closed the share sheet: nothing to do.
        if (error instanceof DOMException && error.name === 'AbortError') return;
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
