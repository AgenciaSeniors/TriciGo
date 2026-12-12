import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Configuración');

export default function ProfileSettingsLayout({ children }: { children: ReactNode }) {
  return children;
}
