// ============================================================
// TriciGo — landing for `https://tricigo.com/app/driver/profile/documents`.
//
// The "documento rechazado" e-mail (driver_document_rejected.ts) links here.
// When the driver app is installed and Android hands it the link (intent
// filter pathPrefix=/app/driver), the app opens its own documents screen
// (apps/driver/app/app/driver/profile/documents.tsx) and this page is never
// seen. Everywhere else (iPhone, a computer, the link opened in the browser,
// "Open supported links" turned off) the link used to end on a 404.
//
// Documents are uploaded only in the driver app, so this page says where and
// how, opens the app through its scheme (tricigo-driver://profile/documents)
// and links the stores. A server component that renders the body
// (DriverDocumentsContent): the server HTML has the whole text, in Spanish, so
// no JavaScript is needed to read it, and the web's language applies once it runs.
// ============================================================

import type { Metadata } from 'next';
import { DriverDocumentsContent } from './DriverDocumentsContent';

export const metadata: Metadata = {
  title: 'Volver a subir tu documento',
  robots: { index: false, follow: false },
};

export default function DriverDocumentsLanding() {
  return <DriverDocumentsContent />;
}
