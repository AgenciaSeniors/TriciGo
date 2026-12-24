'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

/**
 * The way back at the top of the pages of Ajustes. Its name is the text on screen: each page had its
 * own copy with an English one on top, which is what a screen reader said (TG-15).
 */
export function BackToSettings() {
  const { t } = useTranslation('admin');
  return (
    <Link
      href="/settings"
      className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline dark:text-primary-400 lg:min-h-8"
    >
      <ArrowLeft className="h-[16px] w-[16px] shrink-0" aria-hidden="true" />
      {t('settings.back_to_settings')}
    </Link>
  );
}
