'use client';

// The invitations of a pilot business, for its admins (TG-444, 00842). Nobody
// is added directly there: a number is invited, and the person says yes.

import { useEffect, useRef, useState } from 'react';
import { businessService, type BusinessInvitation } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { CorporateAccount } from '@tricigo/types';
import { formatPhoneForDisplay, isValidContactPhone, waMeLink } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button, ButtonLink, IconButton } from '@/components/ui/Button';
import { Group, List, Row } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { invitationError, isInvitationOver } from './invitationErrors';
import { PersonForm } from './PersonForm';

const STATUS: Record<BusinessInvitation['status'], { tone: BadgeTone; textKey: string }> = {
  pending: { tone: 'amber', textKey: 'business_people.pending' },
  declined: { tone: 'neutral', textKey: 'business_people.declined' },
  expired: { tone: 'neutral', textKey: 'business_people.expired' },
};
const SHOWN = 20;
/** Where the invited person answers. */
const LINK = 'https://tricigo.com/profile/corporate';

export function CompanyInvitations({ account, onJoined }: {
  account: Pick<CorporateAccount, 'id' | 'name'>;
  /** An invitation left the list without being taken back here: somebody is in, and the staff is read again. */
  onJoined: () => void;
}) {
  const { t, i18n } = useTranslation('web');
  const { confirm, dialog } = useConfirmDialog();
  const list = useRead(account.id, businessService.getInvitations, { refresh: true });
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [shown, setShown] = useState(SHOWN);
  const [said, setSaid] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  // The form leaves with the focus of who sent it: the new row takes it.
  const [landOn, setLandOn] = useState<string | null>(null);
  const landing = useRef<HTMLLIElement>(null);
  useEffect(() => { landing.current?.focus(); }, [landOn]);

  /** The open ones as last read, or as left by who is here. */
  const open = useRef<string[]>([]);
  const joined = useRef(onJoined);
  joined.current = onJoined;
  useEffect(() => {
    if (!list.data) return;
    const now = new Set(list.data.map((one) => one.id));
    const gone = open.current.some((id) => !now.has(id));
    open.current = list.data.filter((one) => one.status === 'pending').map((one) => one.id);
    if (gone) joined.current();
  }, [list.data]);

  const invite = async (phone: string, role: BusinessInvitation['role']) => {
    const sent = await businessService.invite(account.id, phone, role);
    list.change((now) => [sent, ...now.filter((one) => one.phone !== sent.phone)]);
    setInviting(false);
    setSaid({ tone: 'success', text: t('business_people.sent', { phone: formatPhoneForDisplay(sent.phone) }) });
    setLandOn(sent.id);
  };

  const remove = async (one: BusinessInvitation, phone: string) => {
    // One that is over has nothing to lose.
    if (one.status === 'pending' && !await confirm({
      title: t('business_people.cancel_title'),
      message: t('business_people.cancel_text', { phone }),
      confirmLabel: t('business_people.cancel_confirm'),
      destructive: true,
    })) return;
    setSaid(null);
    setRemoving(one.id);
    try {
      await businessService.revokeInvitation(one.id);
      open.current = open.current.filter((id) => id !== one.id);
      list.change((now) => now.filter((other) => other.id !== one.id));
    } catch (err) {
      console.error('Invitation not taken back:', err);
      setSaid({ tone: 'error', text: t(invitationError(err).textKey) });
      // Answered meanwhile: what the list says is old.
      if (isInvitationOver(err)) void list.reload();
    } finally {
      setRemoving(null);
    }
  };

  const rows = list.data ?? [];
  return (
    <Group title={t('business_people.title')} note={!inviting && list.data?.length === 0 ? t('business_people.how') : undefined}>
      {dialog}
      {list.failed ? (
        <WebErrorState compact title={t('business_people.load_error')} onRetry={list.reload} retrying={list.busy} />
      ) : !list.data ? (
        <WebSkeletonRows count={1} />
      ) : (
        <>
          {inviting
            ? (
              <PersonForm
                id={`invite-${account.id}`}
                phoneLabel={t('business_people.phone')}
                phoneHint={t('business_people.phone_hint')}
                submit={t('business_people.send')}
                submitting={t('business_people.sending')}
                onCancel={() => setInviting(false)}
                send={async (phone, role) => {
                  if (!isValidContactPhone(phone)) throw INVALID_PHONE;
                  await invite(phone, role);
                }}
                errorOf={(err) => {
                  if (err === INVALID_PHONE) return { field: true, text: t('business_people.error.phone') };
                  console.error('Person not invited:', err);
                  const { textKey, field } = invitationError(err);
                  return { field, text: t(textKey) };
                }}
              />
            )
            : <Button wide onClick={() => { setSaid(null); setInviting(true); }}><Icon name="plus" size={18} />{t('business_people.invite')}</Button>}
          {said && <FormMessage tone={said.tone}>{said.text}</FormMessage>}
          {rows.length > 0 && (
            <div className={styles.after}>
              <List label={t('business_people.title')}>
                {rows.slice(0, shown).map((one) => {
                  const phone = formatPhoneForDisplay(one.phone);
                  const role = t(`corporate_role_${one.role}`);
                  const waiting = one.status === 'pending';
                  const chat = waiting ? waMeLink(one.phone, t('business_people.message', { business: account.name, link: LINK })) : null;
                  return (
                    <Row
                      key={one.id}
                      ref={one.id === landOn ? landing : undefined}
                      icon="person"
                      title={phone}
                      detail={waiting
                        ? t('business_people.until', { role, date: formatProfileDate(one.expires_at, i18n.language, { day: 'numeric', month: 'long' }) })
                        : t('business_people.role_only', { role })}
                      state={<Badge tone={STATUS[one.status].tone}>{t(STATUS[one.status].textKey)}</Badge>}
                      end={(
                        <>
                          {chat && <ButtonLink small newTab href={chat}>{t('business_people.tell')}</ButtonLink>}
                          <IconButton
                            icon="trash"
                            label={waiting ? t('business_people.cancel', { phone }) : t('business_people.clear', { phone })}
                            busy={removing === one.id}
                            onClick={() => { void remove(one, phone); }}
                          />
                        </>
                      )}
                    />
                  );
                })}
              </List>
            </div>
          )}
          {rows.length > shown && (
            <div className={styles.after}>
              <Button wide onClick={() => setShown((now) => now + SHOWN)}>{t('business_people.more')}</Button>
            </div>
          )}
        </>
      )}
    </Group>
  );
}

const INVALID_PHONE = new Error('INVALID_PHONE');
