import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Perfil del conductor');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * An address that cannot be a driver's answers 404 (TG-127). Whether an id
 * belongs to a driver is only known with the visitor's session, in the browser.
 */
export default async function DriverProfileLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  if (!UUID.test(userId)) notFound();
  return children;
}
