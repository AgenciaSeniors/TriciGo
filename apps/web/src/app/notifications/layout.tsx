import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Notificaciones');

export default function NotificationsLayout({ children }: { children: ReactNode }) {
  return children;
}
