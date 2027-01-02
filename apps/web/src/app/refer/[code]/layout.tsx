import type { Metadata } from 'next';
import { codeLinkMetadata } from '@/lib/codeLinkShare';

// The page is a client component: its share card lives here (TG-16, gap 7).
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  return codeLinkMetadata('refer', code);
}

export default function ReferCodeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
