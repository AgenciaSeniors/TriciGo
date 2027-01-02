import type { Metadata } from 'next';
import { pageShareMetadata, RECHARGE_PAGE } from '@/lib/siteMetadata';

// The page is a client component and cannot export metadata, so without this
// layout its tab and its Google result used the home page's title (TG-50).
const { title, description, url } = RECHARGE_PAGE;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  ...pageShareMetadata({ title: `${title} | TriciGo`, description, url }),
};

export default function RecargarLayout({ children }: { children: React.ReactNode }) {
  return children;
}
