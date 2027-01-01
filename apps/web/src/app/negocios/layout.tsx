import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Envíos de negocios');

export default function BusinessLayout({ children }: { children: ReactNode }) {
  return children;
}
