'use client';

import { useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { ChapterArt } from './ChapterArt';
import styles from './chapter.module.css';

const guides = {
  business: ['team', 'budget', 'bill'],
  driver: ['vehicles', 'only', 'earn', 'desk'],
  safe: ['share', 'sos', 'report'],
  parcel: ['prep', 'bike', 'code'],
};

const stories = { business: 'equipo', driver: 'piquera', parcel: 'entrega', safe: 'regreso' };
const drivers = ['Pancho', 'Yani', 'Rafa', 'Mariela'];

export function ChapterGuide({ topic }: { topic: keyof typeof guides }) {
  const { t } = useTranslation('web');
  const [selected, setSelected] = useState(0);
  const items = guides[topic];
  const item = items[selected]!;
  const title = t(topic === 'parcel' ? 'explore.codeHeading' : 'explore.' + topic + '1');
  return <div className={styles.guide} data-guide={topic} data-story={stories[topic]} id={topic === 'safe' ? 'seguridad' : undefined}>
    <ChapterArt topic={topic} />
    <div className={styles.caption}>
      <h2>{title}</h2>
      <div className={styles.options} role="group" aria-label={title}>
        {items.map((id, i) => <button key={id} type="button" aria-pressed={i === selected}
          onClick={() => setSelected(i)} aria-controls={topic + '-answer'}>
          {topic === 'driver' ? drivers[i] : t('explore.' + id + '0')}
        </button>)}
      </div>
      <div id={topic + '-answer'} aria-live="polite">
        <p key={item}>
          {topic === 'driver' && <strong>{t('explore.' + item + '0')}. </strong>}
          {t('explore.' + item + '1')}
        </p>
      </div>
    </div>
  </div>;
}
