import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Comprobantes de recarga');

export default function WalletReceiptsLayout({ children }: { children: ReactNode }) {
  return children;
}
