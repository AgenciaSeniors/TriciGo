'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import type { SaveState } from '@/lib/useLatestSave';
import { Icon } from './Icon';
import styles from './ui.module.css';

const SAVED_MS = 2000;

/**
 * For a page that saves each change at once: it stays at the bottom of the
 * screen, near whatever was touched, and a screen reader hears it. "Guardado"
 * leaves by itself; a failure stays until the next change.
 */
export function SaveStatus({ state }: { state: SaveState }) {
  const { t } = useTranslation('common');
  const [old, setOld] = useState(false);
  useEffect(() => {
    setOld(false);
    if (state !== 'saved') return;
    const timer = setTimeout(() => setOld(true), SAVED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const shown = state !== 'idle' && !(state === 'saved' && old);
  return (
    <div className={styles.saveStatus} role={state === 'failed' ? 'alert' : 'status'}>
      {shown && (
        <span className={styles.savePill}>
          <Icon name={state === 'failed' ? 'warning' : state === 'saved' ? 'check' : 'clock'} size={18} />
          {state === 'failed' ? t('web:account.save_error') : state === 'saved' ? t('web.saved') : t('web.saving')}
        </span>
      )}
    </div>
  );
}
