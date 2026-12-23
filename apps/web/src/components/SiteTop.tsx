'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** The CSS variable with the height of the site's top (the offline warning and the header). */
export const SITE_TOP_VAR = '--site-top-h';

/**
 * The sticky top of every page: the live offline warning and the header. It
 * publishes its rendered height as `--site-top-h` on <html>, for what sits
 * under it on a full-screen page: the tracking map's Mapbox logo and buttons
 * (TG-8, track.css). The warning comes and goes, so the height is watched.
 */
export function SiteTop({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const publish = () => {
      document.documentElement.style.setProperty(SITE_TOP_VAR, `${Math.max(0, Math.round(el.offsetHeight))}px`);
    };
    publish();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', publish);
      return () => window.removeEventListener('resize', publish);
    }
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-site-top=""
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        display: 'grid',
        gridTemplateRows: 'auto minmax(0, 1fr)',
        maxHeight: '100dvh',
      }}
    >
      {children}
    </div>
  );
}
