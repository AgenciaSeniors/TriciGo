'use client';

import { Wordmark } from '@/components/ui/Wordmark';

/**
 * Gift deep-link landing (web) — parity con apps/client/app/gift/[code].
 * The code identifies the *recipient* (NOT a referral redemption): resolve it
 * by sending the user to the send-gift screen with the code pre-loaded.
 */
import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { codeFromParam } from '@/lib/codeParam';

export default function GiftCodeLanding() {
  const params = useParams();
  const router = useRouter();
  const { t } = useTranslation('web');
  const code = codeFromParam(params.code);

  useEffect(() => {
    router.replace(code ? `/wallet/gift?code=${encodeURIComponent(code)}` : '/wallet/gift');
  }, [code, router]);

  return (
    <main style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>
        <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>
          <Wordmark />
        </div>
        <h1 style={{ fontSize: '0.875rem', fontWeight: 400, margin: 0 }}>
          {t('gift.opening', { defaultValue: 'Abriendo regalo…' })}
        </h1>
      </div>
    </main>
  );
}
