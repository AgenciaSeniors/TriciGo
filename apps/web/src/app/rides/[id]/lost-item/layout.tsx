import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Reportar objeto perdido');

export default function RidesIdLostItemLayout({ children }: { children: ReactNode }) {
  return children;
}
