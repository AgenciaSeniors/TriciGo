import Image from 'next/image';
import type { CSSProperties } from 'react';
import { rides } from './pickupMotion';
import styles from './scenes.module.css';

export const cast = { triciclo: 'Pancho', moto: 'Yani', auto: 'Rafa', confort: 'Mariela' } as const;
export type Vehicle = keyof typeof cast;
export type Story = 'entrega' | 'jornada' | 'equipo' | 'terminal';

// The heading, link or caption conveys the same information.
export function Illustration({ story }: { story: Story | 'recepcion' | 'malecon' | 'panaderia' }) {
  return (
    <Image className={styles.art} src={`/images/escenas/${story}.webp`} width={story === 'panaderia' ? 840 : 1440} height={story === 'panaderia' ? 560 : 720} unoptimized alt="" />
  );
}

export function StreetScene({ service }: { service: Vehicle | 'mensajeria' }) {
  if (service === 'mensajeria') return <div className={styles.street}><Illustration story="panaderia" /></div>;
  const person = cast[service].toLowerCase();
  const { height, front, rear } = rides[cast[service]];
  const contact = (wheel: typeof front | typeof rear) =>
    `${wheel[5] / 684 * 100}% ${wheel[6] / height * 100}%`;
  const geometry = {
    '--ratio': 684 / height,
    '--front': contact(front),
    '--rear': contact(rear),
    '--base': ((front[6] + rear[6]) / 2 / height * 100) + '%',
    '--slope': Math.atan2(front[6] - rear[6], front[5] - rear[5]) + 'rad',
  } as CSSProperties;
  return (
    <div aria-hidden="true" data-vehicle={service} className={styles.street}>
      <Image className={styles.city} src={`/images/escenas/${person}-ciudad.webp`} alt="" width={720} height={900} unoptimized />
      <div className={styles.chassis} style={geometry}>
        <Image className={styles.vehicle} src={`/images/escenas/${person}-llega.webp`} alt="" width={684} height={height} unoptimized />
      </div>
    </div>
  );
}
