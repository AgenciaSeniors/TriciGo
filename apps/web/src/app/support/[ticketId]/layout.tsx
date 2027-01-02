import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Ticket de soporte');

export default function SupportTicketidLayout({ children }: { children: ReactNode }) {
  return children;
}
