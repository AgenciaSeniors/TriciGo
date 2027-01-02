import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Flota de conductores');

export default function ProfileFleetLayout({ children }: { children: ReactNode }) {
  return children;
}
