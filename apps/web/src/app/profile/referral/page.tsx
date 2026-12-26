'use client';

import { useEffect, useState } from 'react';
import { REFERRAL_ERROR_MESSAGES, referralService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { Referral } from '@tricigo/types';
import { formatCUP } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Fields, TextField } from '@/components/ui/Field';
import { Card, Figures, Group, List, Row, Steps } from '@/components/ui/Group';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useReadAgain } from '@/hooks/useReadAgain';
import { formatProfileDate } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

const STATUS: Record<Referral['status'], { tone: BadgeTone; key: string }> = {
  pending: { tone: 'amber', key: 'web.referral_status_pending' },
  rewarded: { tone: 'green', key: 'web.referral_status_rewarded' },
  invalidated: { tone: 'red', key: 'web.referral_status_invalidated' },
};

/** 1000 as "1,000", as formatCUP writes it. */
const pesos = (cup: number) => cup.toLocaleString('es-CU');

/** "Ana Pérez" as "Ana P.": enough to recognise a friend. */
function shortName(fullName: string | undefined): string | null {
  const [first, second] = (fullName ?? '').trim().split(/\s+/);
  if (!first) return null;
  return second ? `${first} ${second[0]!.toUpperCase()}.` : first;
}

async function readReferrals(userId: string) {
  const [code, invited, referred, amounts] = await Promise.all([
    // From the service: its format is the one applyReferralCode() accepts.
    referralService.getOrCreateReferralCode(userId),
    referralService.getReferralHistory(userId),
    // null: nobody knows. The form is not offered on a guess, and the rest of the page still works (TG-193).
    referralService.hasBeenReferred(userId).catch((err) => { console.error('Could not read if a code was applied:', err); return null; }),
    // Without the amounts the page says "un bono": never one that nobody set.
    referralService.getReferralAmounts().catch(() => null),
  ]);
  return { code, invited, referred, bonus: amounts?.referral_bonus_cup ?? 0, welcome: amounts?.referral_welcome_bonus_cup ?? 0 };
}

export default function ReferralPage() {
  const { userId } = useSessionUserId();
  return <Referrals key={userId ?? ''} userId={userId} />;
}

function Referrals({ userId }: { userId: string | null }) {
  // The web.referral_* keys live in common.json: read from 'web' none was found
  // and English and Portuguese showed the Spanish fallbacks (TG-136).
  const { t, i18n } = useTranslation('common');
  const read = useRead(userId, readReferrals);
  const [applied, setApplied] = useState(false);
  const data = read.data;
  useReadAgain(() => { void read.reload(); }, data?.referred === null);
  return (
    <AccountPage
      title={t('web.referral_title')}
      lead={data && (data.bonus > 0 ? t('web.referral_banner_desc', { bonus: pesos(data.bonus) }) : t('web:account.referral_lead_plain'))}
    >
      {read.failed ? (
        <WebErrorState title={t('web:account.referral_load_error')} onRetry={read.reload} retrying={read.busy} />
      ) : !data ? (
        <WebSkeletonRows count={4} />
      ) : (
        <>
          <Code code={data.code} />

          <Group title={t('web.referral_history_title')}>
            {data.invited.length === 0 ? (
              <CardMessage>{t('web:account.referral_empty')}</CardMessage>
            ) : (
              <div className={styles.stack}>
                <Figures>
                  {[
                    { label: t('web.referral_stat_invited'), value: String(data.invited.length) },
                    { label: t('web.referral_stat_rewarded'), value: String(data.invited.filter((r) => r.status === 'rewarded').length) },
                    { label: t('web.referral_stat_earned'), value: formatCUP(data.invited.reduce((sum, r) => sum + (r.status === 'rewarded' ? r.bonus_amount : 0), 0)) },
                  ]}
                </Figures>
                <Invited list={data.invited} label={t('web.referral_history_title')} language={i18n.language} />
              </div>
            )}
          </Group>

          {/* Its answer stays here: the form it came from is gone once a code is accepted. */}
          {(!data.referred || applied) && (
            <Group title={t('web.referral_apply_title')}>
              {applied
                ? <FormMessage tone="success">{t('web.referral_apply_success')}</FormMessage>
                : data.referred === null
                  ? <WebErrorState compact title={t('web:account.referral_applied_error')} onRetry={read.reload} retrying={read.busy} />
                  : <ApplyCode userId={userId!} onApplied={() => { setApplied(true); read.change((now) => ({ ...now, referred: true })); }} />}
            </Group>
          )}

          <Group title={t('web.referral_how_title')} note={data.referred && !applied ? t('web.referral_already_applied') : undefined}>
            <Steps>
              {[
                t('web.referral_step_1'),
                t('web.referral_step_2'),
                data.bonus > 0 ? t('web.referral_step_3', { bonus: pesos(data.bonus) }) : t('web:account.referral_step_3_plain'),
                ...(data.welcome > 0 ? [t('web.referral_welcome_bonus_note', { bonus: pesos(data.welcome) })] : []),
              ]}
            </Steps>
          </Group>
        </>
      )}
    </AccountPage>
  );
}

function Code({ code }: { code: string }) {
  const { t } = useTranslation('common');
  const link = `https://tricigo.com/refer/${code}`;
  const [said, setSaid] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid({ tone: 'success', text: done });
    } catch {
      setSaid({ tone: 'error', text: t('web:account.copy_failed') });
    }
  };
  const share = async () => {
    setSaid(null);
    try {
      await navigator.share({ title: t('web.referral_share_title'), text: t('web.referral_share_text', { code }), url: link });
    } catch (err) {
      // Closing the share sheet is not a failure.
      if ((err as { name?: string } | null)?.name !== 'AbortError') setSaid({ tone: 'error', text: t('web:account.share_failed') });
    }
  };
  const canShare = typeof navigator.share === 'function';

  return (
    <Group title={t('web.referral_your_code')} note={t('web.referral_same_as_gift')}>
      <Card padded>
        <div className={styles.stack}>
          <p className={styles.code}>{code}</p>
          <p className={styles.text} style={{ overflowWrap: 'anywhere' }}>{link}</p>
          <div className={`${styles.buttons} ${styles.buttonsFill}`}>
            {canShare && <Button look="primary" onClick={() => { void share(); }}>{t('web.referral_share_action')}</Button>}
            <Button look={canShare ? 'secondary' : 'primary'} onClick={() => { void copy(link, t('web:track.share_link_copied')); }}>{t('web:track.share_link')}</Button>
            <Button onClick={() => { void copy(code, t('web:account.code_copied')); }}>{t('web:account.copy_code')}</Button>
          </div>
          {said && <FormMessage tone={said.tone}>{said.text}</FormMessage>}
        </div>
      </Card>
    </Group>
  );
}

function Invited({ list, label, language }: { list: Referral[]; label: string; language: string }) {
  const { t } = useTranslation('common');
  // Names arrive after the list; without them each row says "Persona invitada".
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    void referralService.getInvitedNames(list.map((r) => r.referee_id)).then((found) => { if (alive) setNames(found); });
    return () => { alive = false; };
  }, [list]);
  return (
    <List label={label}>
      {list.map((r) => {
        const state = STATUS[r.status];
        return (
          <Row
            key={r.id}
            icon="person"
            title={shortName(names[r.referee_id]) ?? t('web.referral_guest')}
            detail={`${formatProfileDate(r.created_at, language)}${r.status === 'rewarded' && r.rewarded_at
              ? ` · ${t('web.referral_rewarded_on')} ${formatProfileDate(r.rewarded_at, language)}` : ''}`}
            state={<Badge tone={state.tone}>{t(state.key)}</Badge>}
          />
        );
      })}
    </List>
  );
}

function ApplyCode({ userId, onApplied }: { userId: string; onApplied: () => void }) {
  const { t } = useTranslation('common');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async () => {
    if (sending) return;
    if (!code) { setError(t('profile.referral_code_missing')); return; }
    setError(null);
    setSending(true);
    try {
      await referralService.applyReferralCode(userId, code);
      onApplied();
    } catch (err) {
      const reason = (err as { code?: string } | null)?.code;
      console.error('Referral code not applied:', err);
      setError(reason && reason in REFERRAL_ERROR_MESSAGES
        ? t(`profile.${reason.toLowerCase().replace('referral_', 'referral_error_')}`)
        : t('profile.referral_error'));
      setSending(false);
    }
  };

  return (
    <Card padded>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void apply(); }}>
        <Fields>
          <TextField
            id="referral-code"
            label={t('web.referral_apply_aria')}
            type="text"
            value={code}
            onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/\s/g, '')); setError(null); }}
            placeholder={t('web.referral_apply_placeholder')}
            maxLength={20}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            error={error}
          />
          <Button type="submit" wide busy={sending}>{t(sending ? 'web.referral_applying' : 'web.referral_apply')}</Button>
        </Fields>
      </form>
    </Card>
  );
}
