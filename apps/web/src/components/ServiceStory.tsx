'use client';

import { useState } from 'react';
import Image from 'next/image';
import { useTranslation } from '@tricigo/i18n/web';
import { cast, Illustration, StreetScene, type Vehicle, type Story } from './StreetScene';
import styles from './scenes.module.css';

// Local interaction only. Never connect a driver, create a delivery or change a reservation.
export function ServiceStory({ story }: { story: Vehicle | Story }) {
  const { t } = useTranslation('web');
  const [active, setActive] = useState(false);
  const vehicle = story === 'auto' && active ? 'confort' : story;
  const driver = vehicle in cast ? cast[vehicle as Vehicle] : null;
  const pickup = story === 'triciclo' || story === 'moto';
  const action = {
    triciclo: active ? t('home.demo_close') : t('home.demo_pickup'),
    moto: active ? t('home.demo_close') : t('home.demo_pickup'),
    equipo: active ? t('home.demo_rides') : t('home.demo_report'),
    jornada: active ? t('home.demo_close') : t('home.demo_connect'),
    entrega: active ? t('home.demo_close') : t('home.demo_code'),
    auto: null,
    confort: null,
    terminal: null,
  };
  const button = action[story];
  const rides = ['home.service_auto', 'home.service_moto', 'book.service_confort'];
  const scene = story === 'jornada' && active ? 'malecon'
    : story === 'entrega' && !active ? 'panaderia'
    : story as Story;
  return (
    <div className={styles.story} data-story={story}>
      {story === 'triciclo' && active ? (
        <Image src="/images/blog/como-pedir-tu-primer-viaje.webp" className={styles.art} width={1280} height={640} alt="" />
      ) : driver ? <StreetScene key={vehicle} service={vehicle as Vehicle} /> : <Illustration story={scene} />}
      {story === 'auto' && (
        <div className={styles.strip}>
          <div><small>{t('home.demo_example')}</small>
            <strong aria-live="polite">{driver} · {active ? t('book.service_confort') : t('home.service_auto')}</strong>
          </div>
          <div className={styles.switcher}>
            <button type="button" aria-pressed={!active} onClick={() => setActive(false)}>{t('home.service_auto')}</button>
            <button type="button" aria-pressed={active} onClick={() => setActive(true)}>{t('book.service_confort')}</button>
          </div>
        </div>
      )}
      {button && <div className={styles.strip}>
        <div>
          <small>{t('home.demo_example')}</small>
          <strong aria-live="polite">
            {pickup && <>{driver} · {active ? t('home.demo_pickup') : t('home.demo_moving')}</>}
            {story === 'entrega' && (active ? <>{t('home.demo_delivered')} · {t('home.demo_recipient')} · <b className={styles.digits}>4826</b></> : t('home.demo_pickup'))}
            {story === 'jornada' && (active ? <><i className={styles.dot} />{t('home.demo_online')}</> : cast.moto)}
            {story === 'equipo' && (active ? <>{t('home.demo_report')} · {rides.length}</> :
              <>{t('home.demo_rides')} <i className={styles.counts} aria-hidden="true"><b /><b /><b /></i></>)}
          </strong>
        </div>
        <button type="button" aria-expanded={story === 'equipo' || pickup ? active : undefined} onClick={() => setActive(!active)}>{button}</button>
      </div>}
      {pickup && active && (
        <div className={styles.meeting}>
          <Image src={story === 'triciclo' ? '/images/escenas/pancho-contento.webp' : '/images/escenas/yani-contento.webp'}
            width={88} height={104} unoptimized alt="" />
          <span>{t('home.demo_message')}</span>
        </div>
      )}
      {story === 'equipo' && (
        <div className={styles.report} hidden={!active}>
          {rides.map((service, index) => (
            <div key={service}>
              <span>{t('home.demo_employee', { id: index + 1 })}</span>
              <b>{t(service)}</b>
            </div>
          ))}
          <div>
            <strong>{t('home.fare_count')}</strong>
            <b>{rides.length}</b>
          </div>
        </div>
      )}
    </div>
  );
}
