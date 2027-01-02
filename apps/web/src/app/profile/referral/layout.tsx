import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Programa de referidos');

export default function ProfileReferralLayout({ children }: { children: ReactNode }) {
  return children;
}
