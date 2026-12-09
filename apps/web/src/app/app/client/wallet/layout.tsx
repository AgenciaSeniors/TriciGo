import { Suspense } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Vuelve a la app');

// This page reads useSearchParams(), which needs a <Suspense> boundary for the
// static build. It lives here, not in the root layout: a boundary above every
// page made each notFound() answer 200 (src/__tests__/notFoundStatus.test.ts).
export default function ClientWalletBridgeLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<h1 className="sr-only">Tu recarga en TriciGo</h1>}>{children}</Suspense>;
}
