import React from 'react';
import { useTranslation } from '@tricigo/i18n';
import { LegalDocument } from '@/components/profile/LegalDocument';

export default function PrivacyScreen() {
  const { t } = useTranslation('common');
  return <LegalDocument slug="privacy" defaultTitle={t('profile.privacy', { defaultValue: 'Política de privacidad' })} />;
}
