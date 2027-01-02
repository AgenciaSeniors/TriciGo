import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Escanear el QR de un regalo');

export default function WalletGiftScanLayout({ children }: { children: ReactNode }) {
  return children;
}
