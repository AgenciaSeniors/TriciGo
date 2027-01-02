'use client';

import { useTranslation } from '@tricigo/i18n';
import type { AssistantAudience } from '@tricigo/types';

/** Which of the two apps a page is about: the drivers' or the passengers'. */
export function AppTabs({ value, onChange, disabled }: { value: AssistantAudience; onChange: (audience: AssistantAudience) => void; disabled?: boolean }) {
  const { t } = useTranslation('admin');
  return (
    <div role="group" aria-label={t('assistant_page.app')} className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-line bg-surface-elevated p-1">
      {(['driver', 'rider'] as const).map((audience) => (
        <button key={audience} type="button" aria-pressed={value === audience} disabled={disabled} onClick={() => { if (value !== audience) onChange(audience); }} className={`rounded-lg px-3.5 py-1.5 text-13 font-medium disabled:cursor-not-allowed ${value === audience ? 'bg-ink text-surface' : 'text-ink-muted hover:text-ink'}`}>
          {t(`assistant_page.app_${audience}`)}
        </button>
      ))}
    </div>
  );
}
