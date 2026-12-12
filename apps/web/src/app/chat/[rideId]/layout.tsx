import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Chat del viaje');

export default function ChatRideidLayout({ children }: { children: ReactNode }) {
  return children;
}
