'use client';

import type { ReactNode } from 'react';
import type { CorporateRequestOutcome } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { StateMessage } from '@/components/ui/StateMessage';
import { requestResultKeys } from '@/lib/corporateRequests';

/** A company request as the server has it, never the fields on screen (TG-273): its name, its status and whether this send changed nothing. */
export function RequestResult({ outcome, statusUnavailable, action }: {
  outcome: CorporateRequestOutcome;
  /** The status read has not caught up yet. */
  statusUnavailable?: boolean;
  action: ReactNode;
}) {
  const { t } = useTranslation('web');
  const keys = requestResultKeys(outcome);
  const lines = [
    outcome.name && t('corporate_request.result_name', { name: outcome.name }),
    keys.noteKey && t(keys.noteKey),
    t(keys.descKey),
    statusUnavailable && t('corporate_request.result_status_unavailable'),
  ].filter(Boolean);
  return (
    <StateMessage
      icon={outcome.status === 'rejected' ? 'warning' : outcome.status === 'approved' ? 'check' : 'clock'}
      title={t(keys.titleKey)}
      description={lines.map((line) => <span key={String(line)} style={{ display: 'block', marginTop: 8 }}>{line}</span>)}
    >
      {action}
    </StateMessage>
  );
}
