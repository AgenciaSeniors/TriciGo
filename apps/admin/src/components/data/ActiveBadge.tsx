'use client';

import { useTranslation } from '@tricigo/i18n';

/** Whether something of the configuration is on. Only says it: turning it on or off is a row action. */
export function ActiveBadge({ active }: { active: boolean }) {
  const { t } = useTranslation('admin');
  return (
    <span
      className={`inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-2xs font-medium ${
        active ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-sunken text-ink-muted'
      }`}
    >
      {active ? t('common.active') : t('common.inactive')}
    </span>
  );
}
