import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { pageShareMetadata } from '@/lib/siteMetadata';

const url = 'https://tricigo.com/empresas/registro';
const description =
  'Solicita la cuenta corporativa de TriciGo para tu empresa: viajes de tus empleados con presupuesto y control.';

// The page is a client component and cannot export metadata (TG-127).
export const metadata: Metadata = {
  title: 'Registra tu empresa',
  description,
  alternates: { canonical: url },
  ...pageShareMetadata({ title: 'Registra tu empresa | TriciGo', description, url }),
};

export default function EmpresasRegistroLayout({ children }: { children: ReactNode }) {
  return children;
}
