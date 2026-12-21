import Link from 'next/link';
import styles from './info.module.css';

interface PageHeaderProps {
  title: string;
  backHref: string;
  backLabel: string;
}

export function PageHeader({ title, backHref, backLabel }: PageHeaderProps) {
  return (
    <div className={styles.heading}>
      <Link href={backHref} aria-label={backLabel} className={styles.back}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
      </Link>
      <h1>{title}</h1>
    </div>
  );
}
