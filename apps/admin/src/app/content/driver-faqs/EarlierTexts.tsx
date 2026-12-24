'use client';

// The texts a question has had (admin_support_faq_history), each one once and with who wrote it first.
// Bringing one back only fills the form: like any other change, it reaches the app when it is saved.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supportFaqService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { PanelSupportFaq, SupportFaqVersion } from '@tricigo/types';
import { formatAdminDate } from '@/lib/formatDate';

export const LANGUAGES = ['es', 'en', 'pt'] as const;
export const secondary = 'rounded-lg border border-line px-3.5 py-2 text-[13px] font-medium text-ink hover:bg-surface-sunken disabled:cursor-not-allowed disabled:text-ink-subtle';

type Texts = Omit<SupportFaqVersion, 'revision' | 'is_active' | 'before_approval' | 'saved_at' | 'editor'>;
/** What comes back with an earlier text. Whether it is published, who it is for and its place in the list stay as they are. */
export const textsOf = ({ question_es, answer_es, question_en, answer_en, question_pt, answer_pt, alternates }: Texts): Texts =>
  ({ question_es, answer_es, question_en, answer_en, question_pt, answer_pt, alternates });

/** The first texts came with the database, and an account that was deleted has no name. */
export function useWriter(): (text: { editor: string | null; revision: number }) => string {
  const { t } = useTranslation('admin');
  return ({ editor, revision }) => editor ?? t(revision === 1 ? 'driver_faqs.original_text' : 'driver_faqs.somebody');
}

function earlierThan(current: PanelSupportFaq, versions: readonly SupportFaqVersion[]): SupportFaqVersion[] {
  const key = (faq: Texts) => JSON.stringify(textsOf(faq));
  // Moving or withdrawing a question saves its text again: the oldest one is of who wrote it.
  const byText = new Map<string, SupportFaqVersion>();
  for (const version of [...versions].sort((a, b) => b.revision - a.revision)) byText.set(key(version), version);
  byText.delete(key(current));
  return [...byText.values()].sort((a, b) => b.revision - a.revision);
}

export function EarlierTexts({ base, onBringBack }: { base: PanelSupportFaq; onBringBack: (version: SupportFaqVersion) => void }) {
  const { t } = useTranslation('admin');
  const writer = useWriter();
  const [versions, setVersions] = useState<SupportFaqVersion[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    supportFaqService.history(base.topic, base.audience).then(setVersions, () => setFailed(true));
  }, [base.audience, base.topic]);
  useEffect(load, [load]);
  const earlier = useMemo(() => (versions ? earlierThan(base, versions) : null), [base, versions]);

  const differences = (version: SupportFaqVersion) => [
    ...LANGUAGES.filter((language) => version[`question_${language}`] !== base[`question_${language}`] || version[`answer_${language}`] !== base[`answer_${language}`])
      .map((language) => t(`driver_faqs.language_${language}`).toLowerCase()),
    ...(JSON.stringify(version.alternates) !== JSON.stringify(base.alternates) ? [t('driver_faqs.history_alternates')] : []),
  ].join(', ');

  return (
    <div className="max-h-[440px] overflow-y-auto rounded-xl bg-surface-sunken p-3">
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-ink">
          {t('driver_faqs.history_error')}
          <button type="button" className={`${secondary} bg-surface`} onClick={load}>{t('common.retry')}</button>
        </div>
      ) : !earlier ? (
        <div className="h-20 animate-pulse rounded-lg bg-surface" />
      ) : !earlier.length ? (
        <p className="text-[13px] text-ink-muted">{t('driver_faqs.history_empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={t('driver_faqs.history_title')}>
          {earlier.map((version) => {
            const signed = `${writer(version)}, ${formatAdminDate(version.saved_at)}`;
            return (
              <li key={version.revision} className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-3.5">
                <p className="text-[12.5px] text-ink-muted first-letter:uppercase">{signed}</p>
                <p lang="es" className="text-[13.5px] font-medium leading-snug text-ink">{version.question_es}</p>
                <p lang="es" className="whitespace-pre-line text-[13.5px] leading-relaxed text-ink">{version.answer_es}</p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12.5px] text-ink-muted">{t('driver_faqs.history_differs', { languages: differences(version) })}</span>
                  <button type="button" className={secondary} aria-label={`${t('driver_faqs.history_restore')}: ${signed}`} onClick={() => onBringBack(version)}>
                    {t('driver_faqs.history_restore')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
