import type { useTranslation } from '@tricigo/i18n';

type Translate = ReturnType<typeof useTranslation>['t'];

/**
 * The text of a review tag. The tags live in the database
 * (review_tag_definitions), so one can exist before its translation does: it
 * then shows a generic text, never its key.
 */
export function reviewTagLabel(t: Translate, tagKey: string): string {
  const other = t('ride.tag_other', { ns: 'driver', defaultValue: 'Otro comentario' });
  return t(`ride.tag_${tagKey}`, { ns: 'driver', defaultValue: other });
}
