'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useSupportWhatsApp } from '@/lib/useSupportPhone';

/** A link to the same support WhatsApp as /support, inside the text of a server page. */
export function SupportWhatsAppLink({ style, children }: { style: CSSProperties; children: ReactNode }) {
  return <a href={useSupportWhatsApp()} target="_blank" rel="noopener noreferrer" style={style}>{children}</a>;
}
