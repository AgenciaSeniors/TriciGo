import React from 'react';
import { useTranslation } from '@tricigo/i18n';
import { LegalDocument } from '@/components/profile/LegalDocument';

export default function TermsScreen() {
  const { t } = useTranslation('common');
  return <LegalDocument slug="terms" defaultTitle={t('profile.terms', { defaultValue: 'Términos y condiciones' })} />;
}
