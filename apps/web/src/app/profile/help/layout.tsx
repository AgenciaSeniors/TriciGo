import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Ayuda');

export default function ProfileHelpLayout({ children }: { children: ReactNode }) {
  return children;
}
