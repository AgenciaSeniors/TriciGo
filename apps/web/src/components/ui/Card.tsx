import type { ReactNode } from 'react';
import styles from './info.module.css';

interface CardProps {
  children: ReactNode;
  flush?: boolean;
}

export function Card({ children, flush = false }: CardProps) {
  return <div className={styles.card} data-flush={flush || undefined}>{children}</div>;
}
