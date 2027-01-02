'use client';

import { useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import Image from 'next/image';
import { FareCard } from './FareCard';
import styles from './scenes.module.css';

type Feature = 'precio' | 'pedir-viaje' | 'tricicoin' | 'chat' | 'parada' | 'compartir' | 'regalo';

export function AppExample({ feature }: { feature: Feature }) {
  const { t } = useTranslation('web');
  const [changed, setChanged] = useState(false);
  if (feature === 'precio' || feature === 'pedir-viaje') return <FareCard guide={feature === 'pedir-viaje'} />;
  if (feature === 'regalo') return (
    <div className={styles.gift}>
      <button type="button" aria-expanded={changed} onClick={() => setChanged(!changed)}>
        {changed ? t('home.demo_close') : t('home.demo_gift')}
      </button>
      {changed && <div className={styles.giftCard}>
        <Image src="/images/coins/tricoin-stack.png" width={44} height={44} unoptimized alt="" />
        <strong>{t('book.payment_tricicoin')}</strong>
        <small>{t('home.demo_gift_note')}</small>
      </div>}
    </div>
  );
  if (feature === 'chat') return (
    <div className={styles.chat} aria-hidden="true">
      <span>{t('home.demo_message')}</span>
      <span>{t('home.demo_reply')}</span>
    </div>
  );
  if (feature === 'compartir') return (
    <div className={styles.sample}>
      <small>{t('home.demo_example')}</small>
      <strong>{t('home.demo_share')}</strong>
      <span>{t('home.demo_trusted')} ✓</span>
    </div>
  );
  if (feature === 'parada') return (
    <div className={styles.sample}>
      <small>{t('home.demo_example')}</small>
      <strong aria-live="polite">{t('home.demo_prado')} → {changed && <>{t('home.demo_neptuno')} → </>}{t('home.demo_malecon')}</strong>
      <button type="button" onClick={() => setChanged(!changed)}>{changed ? t('home.demo_replay') : t('home.demo_stop')}</button>
    </div>
  );
  return (
    <div className={styles.sample}>
      <div className={styles.summary}>
        <Image src="/images/coins/tricoin-stack.png" width={56} height={56} alt="" unoptimized />
        <strong>{t('book.payment_tricicoin')}</strong>
      </div>
      <span>{t('home.fare_payment')}</span>
    </div>
  );
}

// Keep the FAQ text, copy link and next action available without the preview.
export function HelpExample({ id }: { id: string }) {
  const { t } = useTranslation('web');
  const [open, setOpen] = useState(false);
  if (id !== 'pedir-viaje' && id !== 'precio' && id !== 'tricicoin') return null;
  return (
    <div className={styles.help}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('home.demo_close') : t('home.demo_open')}
      </button>
      {open && <AppExample feature={id} />}
    </div>
  );
}
