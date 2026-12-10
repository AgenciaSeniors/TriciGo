import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Acerca de');

export default function ProfileAboutLayout({ children }: { children: ReactNode }) {
  return children;
}
