'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';
import { formatCUP } from '@tricigo/utils/currency';
import { useMinimum } from '@/lib/useMinimum';
import styles from './scenes.module.css';

const slugs = { triciclo: 'triciclo_basico', moto: 'moto_standard', auto: 'auto_standard', confort: 'auto_confort' };

export function StartingFare({ vehicle = 'triciclo', detail = false }: { vehicle?: keyof typeof slugs; detail?: boolean }) {
  const { t } = useTranslation('web');
  const fare = useMinimum(slugs[vehicle]);
  if (!fare) return <strong>{t(fare === undefined ? 'book.fares_loading' : 'home.demo_price')}</strong>;
  return <>
    <strong>{t('home.fare_from', { amount: formatCUP(fare.fromCup) })}</strong>
    {detail && <span>{t('home.fare_hours', { start: fare.start, end: fare.end })}{fare.asOf && ' · ' + fare.asOf}</span>}
  </>;
}

export function FareCard({ guide }: { guide: boolean }) {
  const { t } = useTranslation('web');
  const fare = useMinimum(slugs.triciclo);
  return (
    <div className={styles.sample} data-fare-card="">
      <div className={styles.summary}>
        <Image src="/images/vehicles/selection/triciclo.png" width={56} height={56} alt="" unoptimized />
        <div>
          <strong>{t('home.service_triciclo')}</strong>
          <span>{t('home.fare_heading')}</span>
        </div>
      </div>
      {fare && <>
        <div className={styles.total}>
          <span>{t('home.fare_hours', { start: fare.start, end: fare.end })}</span>
          <b data-minimum={fare.fromCup}>{t('home.fare_from', { amount: formatCUP(fare.fromCup) })}</b>
        </div>
        {fare.asOf && <span className={styles.asOf}>{t('home.fare_date', { date: fare.asOf })}</span>}
      </>}
      <span>{t(fare === undefined ? 'book.fares_loading' : fare ? 'home.fare_note' : 'home.fare_missing')}</span>
      <Link href="/book" prefetch={false} className={styles.quote}>{t('home.fare_action')} ↗</Link>
      {guide && <ol className={styles.guide}>
        <li>{t('home.how_step1_title')}</li>
        <li>{t('home.how_step2_title')}</li>
        <li>{t('home.demo_arrival')}</li>
      </ol>}
    </div>
  );
}
