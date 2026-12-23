import React from 'react';
import { useTranslation } from '@tricigo/i18n';
import { DriverLegalDocument } from '@/components/profile/DriverLegalDocument';

export default function TermsScreen() {
  const { t } = useTranslation('common');
  return (
    <DriverLegalDocument
      slug="terms"
      defaultTitle={t('profile.terms', { defaultValue: 'Términos y condiciones' })}
    />
  );
}
