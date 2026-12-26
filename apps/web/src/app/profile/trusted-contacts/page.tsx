'use client';

import { useRef, useState, type FormEvent } from 'react';
import { trustedContactService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { TrustedContact } from '@tricigo/types';
import { formatPhoneForDisplay, isValidContactPhone, normalizeContactPhone } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormButton, FormMessage } from '@/components/FormField';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { CheckField, Fields, TextField } from '@/components/ui/Field';
import { Card, Group, List, Row } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import { SwitchRow } from '@/components/ui/Switch';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

const MAX_CONTACTS = 5;
type ContactSwitch = 'auto_share' | 'is_emergency';

/**
 * Who gets the SOS and the news of a ride (trusted_contacts). One page per account: with another one
 * signed in, in this tab or in another, nothing of the one before is left (TG-481).
 */
export default function TrustedContactsPage() {
  const { userId } = useSessionUserId();
  return <AccountContacts key={userId} userId={userId} />;
}

function AccountContacts({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const contacts = useRead(userId, (id) => trustedContactService.getContacts(id), { refresh: true });
  const [adding, setAdding] = useState(false);
  // What is being saved, "<contact> <switch>" or "<contact> delete": each takes one press at a time.
  const savingRef = useRef<Set<string>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const { confirm, dialog } = useConfirmDialog();
  // The removed row, and the form that closes, leave the page with the focus in them.
  const titleRef = useRef<HTMLHeadingElement>(null);

  async function once(key: string, run: () => Promise<void>) {
    if (savingRef.current.has(key)) return;
    savingRef.current.add(key);
    setSaving(new Set(savingRef.current));
    setNotice(null);
    try {
      await run();
    } finally {
      savingRef.current.delete(key);
      setSaving(new Set(savingRef.current));
    }
  }

  function toggle(contact: TrustedContact, key: ContactSwitch, on: boolean) {
    const show = (value: boolean) => contacts.change((now) => now.map((c) => (c.id === contact.id ? { ...c, [key]: value } : c)));
    void once(`${contact.id} ${key}`, async () => {
      show(on);
      try {
        await trustedContactService.updateContact(contact.id, { [key]: on });
        // Again: a read that started before the server had it may have answered meanwhile.
        show(on);
      } catch (err) {
        console.error('Error updating a trusted contact:', err);
        show(!on);
        setNotice({ tone: 'error', text: t('web.update_contact_error') });
      }
    });
  }

  async function remove(contact: TrustedContact) {
    const sure = await confirm({
      title: t('web.delete_contact_confirm', { name: contact.name }),
      confirmLabel: t('delete'),
      destructive: true,
    });
    if (!sure) return;
    await once(`${contact.id} delete`, async () => {
      try {
        await trustedContactService.deleteContact(contact.id);
        contacts.change((now) => now.filter((c) => c.id !== contact.id));
        setNotice({ tone: 'success', text: t('web:account.contact_deleted') });
        titleRef.current?.focus();
      } catch (err) {
        console.error('Error deleting a trusted contact:', err);
        setNotice({ tone: 'error', text: t('web.delete_contact_error') });
      }
    });
  }

  const list = contacts.data;
  const open = () => { setNotice(null); setAdding(true); };
  return (
    <AccountPage title={t('web.trusted_contacts')} lead={t('web.trusted_contacts_desc')} titleRef={titleRef}>
      {dialog}
      {contacts.failed ? (
        <WebErrorState title={t('web:account.contacts_load_error')} onRetry={contacts.reload} retrying={contacts.busy} />
      ) : !list ? (
        <WebSkeletonList count={3} />
      ) : list.length === 0 && !adding ? (
        <WebEmptyState
          icon="people"
          title={t('web.no_trusted_contacts')}
          description={t('web.trusted_contacts_hint')}
          action={{ label: t('web.add_contact'), onClick: open }}
        />
      ) : (
        <div className={styles.stack}>
          {list.map((contact) => (
            <List key={contact.id} label={contact.name}>
              <Row
                icon="person"
                title={contact.name}
                detail={<ContactDetail contact={contact} />}
                state={contact.is_emergency && <Badge tone="red">{t('web.emergency')}</Badge>}
                end={
                  <IconButton
                    icon="trash"
                    label={t('web.delete_contact_label', { name: contact.name })}
                    busy={saving.has(`${contact.id} delete`)}
                    onClick={() => { void remove(contact); }}
                  />
                }
              />
              <SwitchRow
                title={t('web.auto_share_trip')}
                on={contact.auto_share}
                busy={saving.has(`${contact.id} auto_share`)}
                onChange={(on) => toggle(contact, 'auto_share', on)}
              />
              <SwitchRow
                title={t('web.mark_emergency')}
                on={contact.is_emergency}
                busy={saving.has(`${contact.id} is_emergency`)}
                onChange={(on) => toggle(contact, 'is_emergency', on)}
              />
            </List>
          ))}
        </div>
      )}

      {notice && <FormMessage tone={notice.tone}>{notice.text}</FormMessage>}

      {list && userId && (adding ? (
        <div className={styles.after}>
          <NewContact
            userId={userId}
            onCancel={() => { setAdding(false); titleRef.current?.focus(); }}
            onAdded={(contact) => {
              contacts.change((now) => [...now.filter((other) => other.id !== contact.id), contact]);
              setAdding(false);
              setNotice({ tone: 'success', text: t('web:account.contact_added') });
              titleRef.current?.focus();
            }}
          />
        </div>
      ) : list.length >= MAX_CONTACTS ? (
        <p className={styles.groupNote}>{t('web.max_contacts_reached', { max: MAX_CONTACTS })}</p>
      ) : list.length > 0 && (
        <div className={styles.after}>
          <Button wide onClick={open}><Icon name="plus" size={18} />{t('web.add_contact')}</Button>
        </div>
      ))}

      {list && (
        <Group title={t('web:account.contacts_what')}>
          <Card padded>
            <ul className={styles.bullets}>
              <li>{t('web:account.contacts_what_sos')}</li>
              <li>{t('web:account.contacts_what_trip')}</li>
              <li>{t('web:account.contacts_what_guest')}</li>
            </ul>
          </Card>
        </Group>
      )}
    </AccountPage>
  );
}

function ContactDetail({ contact }: { contact: TrustedContact }) {
  const lines = [formatPhoneForDisplay(contact.phone), contact.email, contact.relationship].filter(Boolean);
  return <>{lines.map((line) => <span key={line} className={styles.line}>{line}</span>)}</>;
}

function NewContact({ userId, onCancel, onAdded }: { userId: string; onCancel: () => void; onAdded: (contact: TrustedContact) => void }) {
  const { t } = useTranslation();
  const { t: tw } = useTranslation('web');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState('');
  const [isEmergency, setIsEmergency] = useState(false);
  const [adding, setAdding] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (adding || !name.trim() || !phone.trim()) return;
    // The SOS goes by SMS: a phone it cannot reach is not saved.
    const phoneProblem = isValidContactPhone(phone) ? null : t('errors.contact_phone_invalid');
    // Optional. With one, the news of a ride go there instead of by SMS.
    const emailProblem = email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? t('web.invalid_email') : null;
    setPhoneError(phoneProblem);
    setEmailError(emailProblem);
    setFormError(null);
    if (phoneProblem || emailProblem) {
      document.getElementById(phoneProblem ? 'tc-phone' : 'tc-email')?.focus();
      return;
    }
    setAdding(true);
    try {
      onAdded(await trustedContactService.addContact({
        user_id: userId,
        name: name.trim(),
        // E.164: D7 can't deliver raw local 8-digit numbers.
        phone: normalizeContactPhone(phone),
        email: email.trim(),
        relationship: relationship.trim(),
        auto_share: true,
        is_emergency: isEmergency,
      }));
    } catch (err) {
      console.error('Error adding trusted contact:', err);
      setAdding(false);
      const message = (err as { message?: string } | null)?.message ?? '';
      if (message.includes('duplicate')) {
        setPhoneError(t('web.duplicate_contact'));
        document.getElementById('tc-phone')?.focus();
      } else {
        setFormError(message === 'Maximum contacts reached' ? t('web.max_contacts_reached', { max: MAX_CONTACTS }) : t('web.add_contact_error'));
      }
    }
  }

  const missing = !name.trim() ? t('web.contact_missing_name') : !phone.trim() ? t('web.contact_missing_phone') : null;
  return (
    <Card padded>
      <form onSubmit={(event) => { void handleAdd(event); }} noValidate>
        <Fields>
          <h2 className={styles.formTitle}>{t('web.new_contact')}</h2>
          <TextField
            id="tc-name" label={t('web.name')} type="text" autoComplete="off" autoFocus
            placeholder="Juan Pérez" value={name} onChange={(e) => setName(e.target.value)}
          />
          <TextField
            id="tc-phone" label={t('web.phone')} type="tel" autoComplete="off"
            placeholder={tw('phone_field.placeholder')} hint={t('trusted_contacts.phone_abroad_hint')} error={phoneError}
            value={phone} onChange={(e) => { setPhone(e.target.value); setPhoneError(null); }}
          />
          <TextField
            id="tc-email" label={t('web.email_optional')} type="email" autoComplete="off" autoCapitalize="none"
            placeholder={tw('trusted_contacts.email_placeholder')} error={emailError}
            value={email} onChange={(e) => { setEmail(e.target.value); setEmailError(null); }}
          />
          <TextField
            id="tc-relationship" label={t('web.relationship')} type="text" autoComplete="off"
            placeholder={t('web.relationship_placeholder')} value={relationship} onChange={(e) => setRelationship(e.target.value)}
          />
          <CheckField id="tc-emergency" label={t('web.mark_emergency')} checked={isEmergency} onChange={setIsEmergency} />
          <div>
            <FormButton id="tc-add" type="submit" disabled={missing !== null} busy={adding} missing={missing}>
              {adding ? t('web.adding') : t('web.add')}
            </FormButton>
            {formError && <FormMessage tone="error">{formError}</FormMessage>}
          </div>
          <Button wide onClick={onCancel}>{t('cancel')}</Button>
        </Fields>
      </form>
    </Card>
  );
}
