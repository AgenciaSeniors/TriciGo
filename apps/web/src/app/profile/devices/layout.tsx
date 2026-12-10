import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Tus dispositivos');

export default function ProfileDevicesLayout({ children }: { children: ReactNode }) {
  return children;
}
