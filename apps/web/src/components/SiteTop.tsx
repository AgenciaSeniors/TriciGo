'use client';

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { coverEdge, showTallFocusFromStart } from '@/lib/coveredEdges';

/**
 * What stays at the top of the window on every page: the offline warning and the header.
 * Its height, whatever it is, is what the pages leave free above the focus and the anchors.
 */
export function SiteTop({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (ref.current ? coverEdge('top', ref.current) : undefined), []);
  useEffect(() => {
    document.addEventListener('focusin', showTallFocusFromStart);
    return () => document.removeEventListener('focusin', showTallFocusFromStart);
  }, []);
  return (
    <div ref={ref} className="site-top">
      {children}
    </div>
  );
}
