'use client';

import { Package } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

/** The driver only takes deliveries ("Solo mensajería", TG-4). */
export function CargoOnlyBadge() {
  const { t } = useTranslation('admin');
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-400">
      <Package size={11} />
      {t('drivers.cargo_only')}
    </span>
  );
}
