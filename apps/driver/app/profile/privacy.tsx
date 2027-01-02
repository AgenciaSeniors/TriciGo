import React from 'react';
import { useTranslation } from '@tricigo/i18n';
import { DriverLegalDocument } from '@/components/profile/DriverLegalDocument';

export default function PrivacyScreen() {
  const { t } = useTranslation('common');
  return (
    <DriverLegalDocument
      slug="privacy"
      defaultTitle={t('profile.privacy', { defaultValue: 'Política de privacidad' })}
    />
  );
}
