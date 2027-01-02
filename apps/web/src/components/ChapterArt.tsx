import Image from 'next/image';
import s from './chapter.module.css';

const pictures = {
  safe: ['/images/escenas/regreso.webp', 878, 494],
  money: ['/images/escenas/familia.webp', 936, 624],
  business: ['/images/escenas/turno.webp', 844, 422],
  driver: ['/images/escenas/piquera.webp', 1728, 576],
  parcel: ['/images/escenas/entrega.webp', 1440, 720],
} as const;

export type Topic = keyof typeof pictures;

export function ChapterArt({ topic }: { topic: Topic }) {
  const [src, width, height] = pictures[topic];
  return <div className={s.frame} data-place={topic} aria-hidden="true">
    <Image unoptimized data-scene={topic} src={src} width={width} height={height} alt="" />
    {topic === 'money' && <Image className={s.coins} unoptimized src="/images/coins/tricoin-stack.png" width={110} height={110} alt="" />}
  </div>;
}
