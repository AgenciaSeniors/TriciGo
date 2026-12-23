'use client';

import { useEffect, useState } from 'react';
import { panelReadService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';

/**
 * Whether the panel numbers already leave out test accounts (migration 00777 applied): true,
 * false (old schema: they include them), null (unknown) or undefined while asking. The probe is
 * cached for the session by the service.
 */
export function useTestAccountsExcluded(): boolean | null | undefined {
  const [state, setState] = useState<boolean | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    void panelReadService.testAccountsExcluded(controller.signal).then(
      (value) => { if (!controller.signal.aborted) setState(value); },
      () => { if (!controller.signal.aborted) setState(null); },
    );
    return () => controller.abort();
  }, []);
  return state;
}

/**
 * One muted line under a number of the panel that says whether it counts test accounts (TG-143):
 * «Sin cuentas de prueba» after 00777, «Incluye cuentas de prueba» before it, nothing when unknown.
 * `excluded` overrides the probe when the page already knows (the reports read).
 */
export function TestAccountsNote({ excluded, className }: { excluded?: boolean | null; className?: string }) {
  const { t } = useTranslation('admin');
  const probed = useTestAccountsExcluded();
  const state = excluded !== undefined ? excluded : probed;
  if (state !== true && state !== false) return null;
  return (
    <p data-testid="test-accounts-note" className={className ?? 'text-[11.5px] text-ink-subtle'}>
      {state ? t('test_accounts.excluded') : t('test_accounts.included')}
    </p>
  );
}
