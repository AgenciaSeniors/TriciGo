import { AppError } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';

/** Why a change was not saved: the codes the service gives, in the words of the panel. */
export function notSavedText(err: unknown, t: (key: string) => string): string {
  if (err instanceof AppError) {
    if (err.code === 'FX_UNAVAILABLE') return t('pricing.rate_unavailable');
    if (err.code === 'NOTHING_WRITTEN') return t('common.nothing_written');
  }
  return getErrorMessage(err);
}
