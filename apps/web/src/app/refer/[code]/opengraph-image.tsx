import { codeLinkAlt } from '@/lib/codeLinkShare';
import { codeLinkImage } from '@/lib/codeLinkImage';

export const runtime = 'nodejs';
export const alt = codeLinkAlt('refer');
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return codeLinkImage('refer', code, size);
}
