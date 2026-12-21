import { WebSkeleton } from '@/components/WebSkeleton';
import styles from './info.module.css';

export function LoadingScreen({ message }: { message: string }) {
  return (
    <div className={styles.loading}>
      <p role="status">{message}</p>
      <div aria-hidden="true"><WebSkeleton width="8rem" height="0.375rem" /></div>
    </div>
  );
}
