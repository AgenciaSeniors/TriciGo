'use client';

// /negocios: a business of the pilot asks for a shipment (TG-446, S10). Nothing
// of the site links here but the company page of somebody who can use it.

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { ShipmentDesk } from '@/components/company/ShipmentDesk';
import { AccountPage } from '@/components/ui/AccountPage';
import { redirectToLogin } from '@/lib/loginReturn';
import { useSession } from '@/lib/useSession';

export default function BusinessShipmentsPage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  const { session, retry, retrying } = useSession();
  const out = session.state === 'out';
  useEffect(() => { if (out) redirectToLogin(router); }, [out, router]);

  return (
    <AccountPage title={t('business_shipment.title')} back={{ href: '/profile/corporate', label: t('corporate_title') }}>
      {session.state === 'in'
        // Another person is another desk: nothing of the one before stays.
        ? <ShipmentDesk key={session.userId} userId={session.userId} />
        : session.state === 'unreachable'
          ? <WebErrorState onRetry={retry} retrying={retrying} />
          : <WebSkeletonRows count={3} />}
    </AccountPage>
  );
}
