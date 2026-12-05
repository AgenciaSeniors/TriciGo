import { getCmsContentServer } from '@/lib/cms-server';
import PrivacyContent from './PrivacyContent';

// The CMS text is read on the server, so it is in the HTML (TG-16). An edit in
// the admin's CMS shows up within 10 minutes.
export const revalidate = 600;

export default async function Page() {
  const content = await getCmsContentServer('privacy');
  return <PrivacyContent initialContent={content} />;
}
