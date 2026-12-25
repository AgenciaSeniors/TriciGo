'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { authService, getSupabaseClient } from '@tricigo/api';
import type { EmailConfirmationStatus } from '@tricigo/types';
import { formatPhoneForDisplay, getErrorMessage, profileEmailSavePlan, realEmail } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { AvatarCropModal } from '@/components/AvatarCropModal';
import { EmailConfirmNotice } from '@/components/EmailConfirmNotice';
import { FormButton, FormMessage } from '@/components/FormField';
import { ProfileAvatar } from '@/components/ProfileAvatar';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button } from '@/components/ui/Button';
import { Fields, TextField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { accountPhone } from '@/lib/accountPhone';
import { useRead } from '@/lib/useRead';
import { stillSignedIn } from '@/lib/useSession';
import { useSessionUserId } from '@/lib/useSessionUserId';

interface Profile {
  name: string;
  /** users.email, which holds an address still waiting for its link; without the status, the session's. */
  email: string;
  /** users.email and whether it is confirmed (get_my_email_status). The session's address changes only once a link is opened. */
  emailStatus: EmailConfirmationStatus | null;
  phone: string | null;
  avatarUrl: string | null;
}

async function readProfile(userId: string): Promise<Profile> {
  const [{ data: { session } }, row, emailStatus] = await Promise.all([
    getSupabaseClient().auth.getSession(),
    authService.getUserById(userId),
    authService.getMyEmailStatus(),
  ]);
  const user = session?.user;
  const meta = user?.user_metadata;
  return {
    name: meta?.full_name || meta?.name || row?.full_name || '',
    email: emailStatus ? emailStatus.email ?? '' : realEmail(user?.email) ?? '',
    emailStatus,
    phone: accountPhone(row?.phone, user?.phone),
    avatarUrl: meta?.avatar_url ?? row?.avatar_url ?? null,
  };
}

export default function EditProfilePage() {
  const { t } = useTranslation();
  const { userId } = useSessionUserId();
  const profile = useRead(userId, readProfile);
  return (
    <AccountPage title={t('web.edit_profile')}>
      {profile.data && userId ? (
        // The form starts from what was read and is the person's from then on.
        <ProfileForm key={userId} userId={userId} profile={profile.data} />
      ) : profile.failed ? (
        <WebErrorState onRetry={profile.reload} retrying={profile.busy} />
      ) : (
        <WebSkeletonList count={3} />
      )}
    </AccountPage>
  );
}

type Message = { tone: 'error' | 'success'; text: string };
/** What the fields of the form hold. */
type Typed = { name: string; email: string };
const same = (a: Typed, b: Typed) => a.name === b.name && a.email === b.email;

function ProfileForm({ userId, profile }: { userId: string; profile: Profile }) {
  const { t } = useTranslation();
  const [name, setName] = useState(profile.name);
  // The saved name, as /profile shows it, not the one being typed.
  const [savedName, setSavedName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [savedEmail, setSavedEmail] = useState(profile.email);
  const [emailStatus, setEmailStatus] = useState(profile.emailStatus);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  // Beside the button that was pressed, until the next change: it used to
  // float over the header for two seconds and a half, and no reader said it.
  const [message, setMessage] = useState<Message | null>(null);
  // The fields stay open while they are saved, and the line can be slow: the
  // answer is about what was sent, which may not be what they hold by then.
  const typed: Typed = { name, email };
  const now = useRef(typed);
  now.current = typed;

  async function loadEmailStatus() {
    const status = await authService.getMyEmailStatus();
    if (status) setEmailStatus(status);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const nameProblem = name.trim() ? null : t('web.name_required');
    const emailProblem = email.trim() && !email.includes('@') ? t('web.email_invalid') : null;
    setNameError(nameProblem);
    setEmailError(emailProblem);
    setMessage(null);
    if (nameProblem || emailProblem) {
      document.getElementById(nameProblem ? 'pe-name' : 'pe-email')?.focus();
      return;
    }
    // users.email is written directly only to clear it; a new address goes through
    // add-email-with-verification (see profileEmailSavePlan). An unchanged address,
    // even with other capitals, sends nothing and keeps its confirmation.
    const emailPlan = profileEmailSavePlan(email, savedEmail);
    const sent = typed;
    setSaving(true);
    try {
      // public.users is the name drivers and the apps read; the session's
      // metadata is the copy this site shows. supabase-js answers a failure in
      // `error` instead of throwing, so both are checked: before, "Guardado"
      // showed even when nothing had been saved (TG-136).
      await authService.updateProfile(userId, { full_name: name.trim() });
      await stillSignedIn(userId);
      const { error } = await getSupabaseClient().auth.updateUser({ data: { full_name: name.trim() } });
      if (error) throw error;
      setSavedName(name.trim());

      // Same path as the apps: the address is confirmed by a link to it before
      // it reaches the auth account. auth.updateUser({ email }) applied it
      // immediately and GoTrue marked it confirmed (autoconfirm is on), so an
      // account could claim someone else's address.
      if (emailPlan.clear) {
        await authService.updateProfile(userId, { email: null });
        setSavedEmail('');
        setEmailStatus(null);
      }
      if (emailPlan.send) {
        await stillSignedIn(userId);
        await authService.addBackupEmail(emailPlan.send);
        setSavedEmail(emailPlan.send.toLowerCase());
        void loadEmailStatus();
      }
      const linkSent = emailPlan.send ? t('web.email_confirm_sent', { email: emailPlan.send }) : null;
      setMessage(same(sent, now.current)
        ? { tone: 'success', text: linkSent ?? t('web.saved') }
        // Never "Guardado" over something that was not sent.
        : { tone: 'error', text: [linkSent, t('web:account.profile_changed_while_saving')].filter(Boolean).join(' ') });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'email_already_taken' || code === 'invalid_email') {
        const problem = t(code === 'email_already_taken' ? 'web.email_taken' : 'web.email_invalid');
        if (now.current.email === sent.email) {
          setEmailError(problem);
          document.getElementById('pe-email')?.focus();
        } else {
          // Of the address that was sent, not of the one in the field now.
          setMessage({ tone: 'error', text: `${sent.email.trim()}: ${problem}` });
        }
      } else {
        setMessage({ tone: 'error', text: getErrorMessage(err) });
      }
    } finally {
      setSaving(false);
    }
  }

  // The notice shows while the field still holds the address waiting for its link.
  const pendingEmail =
    emailStatus?.status === 'unconfirmed' && emailStatus.email && email.trim().toLowerCase() === emailStatus.email.toLowerCase()
      ? emailStatus.email
      : null;

  return (
    <Card padded>
      <PhotoField userId={userId} name={savedName} url={profile.avatarUrl} />
      <form onSubmit={(event) => { void handleSave(event); }} noValidate>
        <Fields>
          <TextField
            id="pe-name"
            label={t('web.full_name')}
            type="text"
            autoComplete="name"
            value={name}
            error={nameError}
            onChange={(e) => { setName(e.target.value); setNameError(null); setMessage(null); }}
          />
          <div>
            <TextField
              id="pe-email"
              label={t('web.email')}
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              value={email}
              error={emailError}
              aria-describedby={pendingEmail ? 'pe-email-notice' : undefined}
              onChange={(e) => { setEmail(e.target.value); setEmailError(null); setMessage(null); }}
            />
            {pendingEmail && (
              <EmailConfirmNotice
                id="pe-email-notice"
                variant="field"
                email={pendingEmail}
                linkSentAt={emailStatus?.linkSentAt ?? null}
                onLinkSent={() => { void loadEmailStatus(); }}
              />
            )}
          </div>
          {/* Read-only, as in the app: the number is the account's login and only
              link-phone changes it, with an SMS code (TG-136). */}
          <TextField
            id="pe-phone"
            label={t('web.phone')}
            type="tel"
            readOnly
            value={formatPhoneForDisplay(profile.phone)}
            placeholder={t('web.phone_none')}
            hint={profile.phone
              ? t('web.phone_locked_hint')
              : <Link href="/verify-phone" className={styles.textLink}>{t('web.phone_confirm_link')}</Link>}
          />
          <div>
            <FormButton
              id="pe-save"
              type="submit"
              disabled={!name.trim()}
              busy={saving}
              missing={name.trim() ? null : t('web.save_missing_name')}
            >
              {saving ? t('web.saving') : t('web.save_changes')}
            </FormButton>
            {message && <FormMessage tone={message.tone}>{message.text}</FormMessage>}
          </div>
        </Fields>
      </form>
    </Card>
  );
}

/**
 * The photo, as the app changes it (apps/client/app/profile/edit.tsx): the
 * browser's own picker, which on a phone offers the camera too, then the crop,
 * which returns the same 384×384 JPEG, then avatars/<userId>/avatar.jpg.
 */
function PhotoField({ userId, name, url }: { userId: string; name: string; url: string | null }) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [current, setCurrent] = useState(url);
  const [message, setMessage] = useState<Message | null>(null);

  // The picked file is freed when the crop closes, not whenever the browser gets to it.
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked); }, [picked]);

  function onPicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Picking the same file again has to count as a change too.
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setMessage({ tone: 'error', text: t('web.avatar_not_image') });
      return;
    }
    setMessage(null);
    setPicked(URL.createObjectURL(file));
  }

  /** Throws if it could not be saved: the crop stays open and says it. */
  async function upload(blob: Blob) {
    const supabase = getSupabaseClient();
    const path = `${userId}/avatar.jpg`;
    // Through the storage-upload Edge Function, which checks that the folder
    // is the caller's: the bucket takes no upload straight from a browser.
    const form = new FormData();
    form.append('file', blob, 'avatar.jpg');
    form.append('bucket', 'avatars');
    form.append('path', path);
    form.append('upsert', 'true');
    form.append('contentType', 'image/jpeg');
    const { data, error } = await supabase.functions.invoke('storage-upload', { body: form });
    if (error) throw error;
    if ((data as { error?: string } | null)?.error) throw new Error(String((data as { error?: string }).error));
    const next = `${supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl}?t=${Date.now()}`;
    // The session's metadata is what this site and the apps show; public.users
    // is what the lists read, and best effort.
    await stillSignedIn(userId);
    const { error: metadataError } = await supabase.auth.updateUser({ data: { avatar_url: next } });
    if (metadataError) throw metadataError;
    await supabase.from('users').update({ avatar_url: next }).eq('id', userId).then(() => {}, () => {});
    setCurrent(next);
    setPicked(null);
    setMessage({ tone: 'success', text: t('profile.photo_updated') });
  }

  return (
    <div className={styles.photo}>
      <ProfileAvatar url={current} name={name} style={{ width: 80, height: 80 }} />
      <Button small onClick={() => inputRef.current?.click()}>
        <Icon name="camera" size={18} />
        {t('profile.change_photo')}
      </Button>
      <input ref={inputRef} type="file" accept="image/*" hidden aria-label={t('profile.change_photo')} onChange={onPicked} />
      {message && <div className={styles.photoMessage}><FormMessage tone={message.tone}>{message.text}</FormMessage></div>}
      {picked && (
        <AvatarCropModal
          imageUrl={picked}
          onCancel={() => setPicked(null)}
          onUnreadable={() => {
            setPicked(null);
            setMessage({ tone: 'error', text: t('web:account.photo_unreadable') });
          }}
          onConfirm={upload}
        />
      )}
    </div>
  );
}
