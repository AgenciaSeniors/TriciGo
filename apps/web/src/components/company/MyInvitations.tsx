'use client';

// The businesses that invited the signed-in person (TG-444, 00842). They are
// for the number the account confirmed: the server decides which.

import { useEffect, useRef, useState } from 'react';
import { businessService, type MyBusinessInvitation } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { Button } from '@/components/ui/Button';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { invitationError, isInvitationOver } from './invitationErrors';

export function MyInvitations({ userId, onJoined, onOpen }: {
  userId: string;
  onJoined: () => void;
  /** Whether there is one to answer: the page's own introduction goes after it. */
  onOpen: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation('web');
  const mine = useRead(userId, businessService.getMyInvitations, { refresh: true });
  const [answering, setAnswering] = useState<{ id: string; accept: boolean } | null>(null);
  const [said, setSaid] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const waiting = !!mine.data?.length;
  useEffect(() => { onOpen(waiting); return () => onOpen(false); }, [onOpen, waiting]);

  const answer = async (one: MyBusinessInvitation, accept: boolean) => {
    if (answering) return;
    setAnswering({ id: one.id, accept });
    setSaid(null);
    /** It leaves the page, with the focus of who pressed: what is said about it takes it. */
    const drop = () => { mine.change((now) => now.filter((other) => other.id !== one.id)); box.current?.focus(); };
    try {
      await businessService.answerInvitation(one.id, accept);
      setSaid({ tone: 'success', text: t(accept ? 'business_people.accepted' : 'business_people.answered_no', { business: one.business_name }) });
      drop();
      if (accept) onJoined();
    } catch (err) {
      console.error('Invitation not answered:', err);
      setSaid({ tone: 'error', text: t(invitationError(err).textKey) });
      if (isInvitationOver(err)) drop();
    } finally {
      setAnswering(null);
    }
  };

  if (mine.failed) return <div className={styles.pageNotice}><WebErrorState compact title={t('business_people.load_error')} onRetry={mine.reload} retrying={mine.busy} /></div>;
  if (!waiting && !said) return null;
  return (
    <div ref={box} tabIndex={-1} className={styles.pageNotice} style={{ outline: 'none' }}>
      {said && <FormMessage tone={said.tone}>{said.text}</FormMessage>}
      {waiting && (
        <Group title={t('business_people.mine')}>
          <div className={styles.stack}>
            {mine.data!.map((one) => (
              <Card key={one.id} padded>
                <div className={styles.stack}>
                  <p className={`${styles.text} ${styles.strong}`}>
                    {one.invited_by
                      ? t('business_people.mine_from', { name: one.invited_by, business: one.business_name })
                      : t('business_people.mine_business', { business: one.business_name })}
                  </p>
                  <p className={styles.text}>{t(one.role === 'admin' ? 'business_people.mine_admin' : 'business_people.mine_employee')}</p>
                  <p className={styles.text}>{t('business_people.mine_shares')}</p>
                  <p className={styles.text}>{t('business_people.mine_until', { date: formatProfileDate(one.expires_at, i18n.language, { day: 'numeric', month: 'long' }) })}</p>
                  <Button look="primary" wide busy={answering?.id === one.id && answering.accept} aria-label={t('business_people.accept_label', { business: one.business_name })} onClick={() => { void answer(one, true); }}>{t('business_people.accept')}</Button>
                  <Button wide busy={answering?.id === one.id && !answering.accept} aria-label={t('business_people.decline_label', { business: one.business_name })} onClick={() => { void answer(one, false); }}>{t('business_people.decline')}</Button>
                </div>
              </Card>
            ))}
          </div>
        </Group>
      )}
    </div>
  );
}
