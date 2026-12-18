'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import type { User } from '@supabase/supabase-js';
import Link from 'next/link';
import { authService, getSupabaseClient } from '@tricigo/api';
import type { EmailConfirmationStatus } from '@tricigo/types';
import { getErrorMessage, profileEmailSavePlan, realEmail, formatPhoneForDisplay } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { AvatarCropModal } from '@/components/AvatarCropModal';
import { EmailConfirmNotice } from '@/components/EmailConfirmNotice';
import { accountPhone } from '@/lib/accountPhone';
import { FormButton, FormField } from '@/components/FormField';
import { ProfileAvatar } from '@/components/ProfileAvatar';

export default function EditProfilePage() {
  const { t } = useTranslation();
  const [userId, setUserId] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [phoneLoading, setPhoneLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [originalEmail, setOriginalEmail] = useState('');
  // users.email and whether it is confirmed (get_my_email_status). The session's
  // address (auth.users) changes only once a link is opened, so a pending address
  // lives here and not in the session.
  const [emailStatus, setEmailStatus] = useState<EmailConfirmationStatus | null>(null);
  const loadEmailStatus = useCallback(() => {
    authService.getMyEmailStatus().then((s) => {
      if (s) setEmailStatus(s);
    });
  }, []);
  const [saving, setSaving] = useState(false);
  // Errors shown under their field (TG-135): before, an alert() said it.
  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [toastIsSuccess, setToastIsSuccess] = useState(false);

  // ── Avatar upload + crop state ──
  // The flow mirrors mobile (apps/client/app/profile/edit.tsx):
  //   1. User clicks the avatar → hidden file input opens
  //   2. On file pick we create an object URL and open the crop modal
  //   3. The crop modal returns a JPEG blob (384×384, q=0.7 — same
  //      output spec as mobile so the avatars bucket sees consistent
  //      file sizes regardless of the upload source)
  //   4. Upload to Supabase storage `avatars/<userId>/avatar.jpg`,
  //      cache-bust the URL, persist on user_metadata + profiles row.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImageUrl, setPendingImageUrl] = useState<string | null>(null);
  const [avatarUrlState, setAvatarUrlState] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setUser(session?.user ?? null);
      setAuthLoading(false);
      if (session?.user) {
        const meta = session.user.user_metadata;
        setFullName(meta?.full_name || meta?.name || '');
        const sessionPhone = session.user.phone;
        setPhone(accountPhone(null, sessionPhone));
        authService.getUserById(session.user.id)
          .then((profile) => setPhone(accountPhone(profile?.phone, sessionPhone)))
          .catch(() => { /* the session's number stays */ })
          .finally(() => setPhoneLoading(false));
        const sessionEmail = realEmail(session.user.email) ?? '';
        setEmail(sessionEmail);
        setOriginalEmail(sessionEmail);
        setAvatarUrlState((meta?.avatar_url as string | undefined) ?? null);
        // Prefer users.email, which holds an address still waiting for its link.
        // Without the status (RPC unavailable) the session's address stays.
        authService.getMyEmailStatus().then((s) => {
          if (!s) return;
          setEmailStatus(s);
          const stored = s.email ?? '';
          setOriginalEmail(stored);
          // Keep whatever the user already typed while this loaded.
          setEmail((typed) => (typed === sessionEmail ? stored : typed));
        });
      }
    });
  }, []);

  // Revoke the object URL when the modal closes — same lifecycle the
  // browser would apply at GC, but we want it deterministic to avoid
  // memory pressure if the user opens the picker repeatedly.
  useEffect(() => {
    return () => {
      if (pendingImageUrl) URL.revokeObjectURL(pendingImageUrl);
    };
  }, [pendingImageUrl]);

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setToastIsSuccess(false);
      setToast(t('web.avatar_not_image', { defaultValue: 'El archivo debe ser una imagen.' }));
      e.target.value = '';
      return;
    }
    const url = URL.createObjectURL(file);
    setPendingImageUrl(url);
    // Reset the input so picking the same file again still fires onChange.
    e.target.value = '';
  };

  const handleCropConfirm = async (blob: Blob) => {
    if (!userId) return;
    setUploadingAvatar(true);
    try {
      const supabase = getSupabaseClient();
      const filePath = `${userId}/avatar.jpg`;
      // Upload via the storage-upload Edge Function (service-role): since the
      // publishable-key migration the Storage service rejects the browser
      // session's user JWT as `anon`, so a direct .upload() fails the
      // authenticated-only RLS. The EF authenticates the caller and checks the
      // path is their own avatar folder, then uploads with service-role.
      // (Same fix as mobile uploadFileFromUri.)
      const fd = new FormData();
      fd.append('file', blob, 'avatar.jpg');
      fd.append('bucket', 'avatars');
      fd.append('path', filePath);
      fd.append('upsert', 'true');
      fd.append('contentType', 'image/jpeg');
      const { data: upRes, error: uploadErr } = await supabase.functions.invoke('storage-upload', { body: fd });
      if (uploadErr) throw uploadErr;
      if ((upRes as { error?: string } | null)?.error) throw new Error(String((upRes as { error?: string }).error));
      const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(filePath);
      const publicUrl = `${urlData.publicUrl}?t=${Date.now()}`;

      // Persist on auth user_metadata so other clients (mobile) and
      // RLS-aware queries see the new URL.
      await supabase.auth.updateUser({ data: { avatar_url: publicUrl } });
      // Mirror to public.users.avatar_url so listings via
      // authService.getUserById() return the new URL too.
      try {
        await supabase.from('users').update({ avatar_url: publicUrl }).eq('id', userId);
      } catch { /* RLS may block depending on policy; auth metadata is the primary source */ }

      setAvatarUrlState(publicUrl);
      setUser((prev) => prev ? { ...prev, user_metadata: { ...(prev.user_metadata ?? {}), avatar_url: publicUrl } } : prev);
      setToastIsSuccess(true);
      setToast(t('profile.photo_updated', { defaultValue: 'Foto actualizada' }));

      // Close the modal + free the object URL.
      if (pendingImageUrl) URL.revokeObjectURL(pendingImageUrl);
      setPendingImageUrl(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setToastIsSuccess(false);
      setToast(msg || t('web.avatar_upload_failed', {
        defaultValue: 'No se pudo subir la foto. Intenta con una imagen más pequeña.',
      }));
    } finally {
      setUploadingAvatar(false);
    }
  };

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 2500);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const handleSave = async () => {
    if (!userId) return;
    const nameProblem = fullName.trim() ? null : t('web.name_required', { defaultValue: 'El nombre no puede estar vacío' });
    const emailProblem = email.trim() && !email.includes('@')
      ? t('web.email_invalid', { defaultValue: 'Ingresa un correo electrónico válido' })
      : null;
    setNameError(nameProblem);
    setEmailError(emailProblem);
    if (nameProblem || emailProblem) {
      document.getElementById(nameProblem ? 'pe-name' : 'pe-email')?.focus();
      return;
    }
    // users.email is written directly only to clear it; a new address goes through
    // add-email-with-verification (see profileEmailSavePlan). An unchanged address,
    // even with other capitals, sends nothing and keeps its confirmation.
    const emailPlan = profileEmailSavePlan(email, originalEmail);
    setSaving(true);
    try {
      const supabase = getSupabaseClient();
      // public.users is the name drivers and the apps read; the session's
      // metadata is the copy this site shows. supabase-js answers a failure in
      // `error` instead of throwing, so both are checked: before, "Guardado"
      // showed even when nothing had been saved (TG-136).
      await authService.updateProfile(userId, { full_name: fullName.trim() });
      const { error: metadataError } = await supabase.auth.updateUser({
        data: { full_name: fullName.trim() },
      });
      if (metadataError) throw metadataError;
      setUser((prev) => prev ? { ...prev, user_metadata: { ...(prev.user_metadata ?? {}), full_name: fullName.trim() } } : prev);

      // Same path as the apps: the address is confirmed by a link to it before
      // it reaches the auth account. auth.updateUser({ email }) applied it
      // immediately and GoTrue marked it confirmed (autoconfirm is on), so an
      // account could claim someone else's address.
      let emailPending = false;
      if (emailPlan.clear) {
        await authService.updateProfile(userId, { email: null });
        setOriginalEmail('');
        setEmailStatus(null);
      }
      if (emailPlan.send) {
        await authService.addBackupEmail(emailPlan.send);
        emailPending = true;
        setOriginalEmail(emailPlan.send.toLowerCase());
        loadEmailStatus();
      }

      setToastIsSuccess(true);
      setToast(
        emailPending
          ? t('web.email_confirm_sent', {
              email: emailPlan.send,
              defaultValue: 'Guardado. Te enviamos un enlace a {{email}} para confirmar tu correo.',
            })
          : t('web.saved', { defaultValue: 'Guardado' }),
      );
    } catch (err) {
      setToastIsSuccess(false);
      const code = (err as { code?: string })?.code;
      if (code === 'email_already_taken' || code === 'invalid_email') {
        setEmailError(code === 'email_already_taken'
          ? t('web.email_taken', { defaultValue: 'Ese correo ya pertenece a otra cuenta de TriciGo.' })
          : t('web.email_invalid', { defaultValue: 'Ingresa un correo electrónico válido' }));
      }
      setToast(
        code === 'email_already_taken'
          ? t('web.email_taken', { defaultValue: 'Ese correo ya pertenece a otra cuenta de TriciGo.' })
          : code === 'invalid_email'
            ? t('web.email_invalid', { defaultValue: 'Ingresa un correo electrónico válido' })
            : getErrorMessage(err),
      );
    } finally {
      setSaving(false);
    }
  };

  // The notice shows while the field still holds the address waiting for its link.
  const pendingEmail =
    emailStatus?.status === 'unconfirmed' &&
    emailStatus.email &&
    email.trim().toLowerCase() === emailStatus.email.toLowerCase()
      ? emailStatus.email
      : null;

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '1rem' }}>
        <p style={{ color: 'var(--text-secondary)' }}>{t('web.login_required_edit', { defaultValue: 'Inicia sesión para editar tu perfil' })}</p>
        <Link href="/login" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          {t('web.login', { defaultValue: 'Iniciar sesión' })}
        </Link>
      </div>
    );
  }

  const avatarUrl = avatarUrlState ?? user?.user_metadata?.avatar_url ?? null;
  // The saved name, as /profile shows it, not the one being typed.
  const avatarName = user?.user_metadata?.full_name || user?.user_metadata?.name || 'Usuario';

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      {/* Toast */}
      {toast && (
        <div style={{
          position: 'fixed',
          top: 24,
          left: '50%',
          transform: 'translateX(-50%)',
          background: toastIsSuccess ? 'var(--success)' : 'var(--error)',
          color: '#fff',
          padding: '0.75rem 1.5rem',
          borderRadius: '0.75rem',
          fontSize: '0.9rem',
          fontWeight: 600,
          zIndex: 1000,
          boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
        }}>
          {toast}
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem' }}>
        <Link href="/profile" aria-label={t('back', { defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('web.edit_profile', { defaultValue: 'Editar perfil' })}</h1>
      </div>

      {/* Avatar — clickable, opens hidden file input → crop modal flow.
          Mirrors mobile profile/edit which surfaces an action sheet for
          camera/gallery; web keeps it simple with the browser's native
          file picker (no camera intent on most desktop browsers, and on
          mobile browsers the picker exposes both options). */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '2rem', gap: '0.5rem' }}>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploadingAvatar}
          aria-label={t('a11y.change_profile_photo', { defaultValue: 'Cambiar foto de perfil' })}
          style={{
            position: 'relative',
            background: 'transparent',
            border: 0,
            padding: 0,
            cursor: uploadingAvatar ? 'wait' : 'pointer',
          }}
        >
          {/* The same avatar as /profile (V39): before, this page drew a gray
              silhouette with a flat orange ring, and the profile the initial in
              the gradient ring. */}
          <ProfileAvatar url={avatarUrl} name={avatarName} />
          {/* Camera badge overlay — visual cue that the avatar is editable */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute', bottom: 0, right: 0,
              width: 28, height: 28, borderRadius: '50%',
              background: 'var(--primary)', color: 'var(--on-primary)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '0.875rem', boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
            }}
          >
            📷
          </div>
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploadingAvatar}
          style={{
            // 44 px tall: the text alone made a 15 px target (V39).
            minHeight: 44, padding: '0.5rem 1rem',
            background: 'transparent', border: 0,
            color: uploadingAvatar ? 'var(--text-tertiary)' : 'var(--primary-text)',
            fontSize: '0.85rem', fontWeight: 600,
            cursor: uploadingAvatar ? 'wait' : 'pointer',
          }}
        >
          {uploadingAvatar
            ? t('web.uploading_photo', { defaultValue: 'Subiendo...' })
            : t('profile.change_photo', { defaultValue: 'Cambiar foto' })}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={onFilePicked}
          style={{ display: 'none' }}
        />
      </div>

      {/* Crop modal — only mounts when an image is pending. */}
      <AvatarCropModal
        visible={!!pendingImageUrl}
        imageUrl={pendingImageUrl}
        onCancel={() => {
          if (pendingImageUrl) URL.revokeObjectURL(pendingImageUrl);
          setPendingImageUrl(null);
        }}
        onConfirm={handleCropConfirm}
      />

      {/* Form */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <FormField id="pe-name" label={t('web.full_name', { defaultValue: 'Nombre completo' })} error={nameError}>
          {(control) => (
            <input
              {...control}
              type="text"
              value={fullName}
              autoComplete="name"
              onChange={(e) => { setFullName(e.target.value); setNameError(null); }}
              className="input-base"
              style={{ padding: '0.75rem 1rem', borderRadius: '0.75rem', fontSize: '0.95rem' }}
            />
          )}
        </FormField>

        <FormField id="pe-email" label={t('web.email', { defaultValue: 'Correo electrónico' })} error={emailError}>
          {(control) => (
            <input
              {...control}
              type="email"
              value={email}
              autoComplete="email"
              onChange={(e) => { setEmail(e.target.value); setEmailError(null); }}
              aria-describedby={[control['aria-describedby'], pendingEmail ? 'pe-email-notice' : null].filter(Boolean).join(' ') || undefined}
              className="input-base"
              style={{ padding: '0.75rem 1rem', borderRadius: '0.75rem', fontSize: '0.95rem' }}
            />
          )}
        </FormField>
        {pendingEmail && (
          <div style={{ marginTop: '-0.75rem' }}>
            <EmailConfirmNotice
              id="pe-email-notice"
              variant="field"
              email={pendingEmail}
              linkSentAt={emailStatus?.linkSentAt ?? null}
              onLinkSent={loadEmailStatus}
            />
          </div>
        )}

        <div>
          <label htmlFor="pe-phone" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
            {t('web.phone', { defaultValue: 'Teléfono' })}
          </label>
          {/* Read-only, as in the app: the number is the account's login and only
              link-phone changes it, with an SMS code (TG-136). */}
          <input
            id="pe-phone"
            type="tel"
            value={formatPhoneForDisplay(phone)}
            placeholder={phoneLoading ? '' : t('web.phone_none')}
            readOnly
            aria-describedby="pe-phone-hint"
            className="input-base"
            style={{ padding: '0.75rem 1rem', borderRadius: '0.75rem', fontSize: '0.95rem', background: 'var(--bg-page)', color: 'var(--text-secondary)' }}
          />
          <p id="pe-phone-hint" style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            {phone || phoneLoading
              ? t('web.phone_locked_hint')
              : <Link href="/verify-phone" style={{ color: 'var(--primary-text)', fontWeight: 600 }}>{t('web.phone_confirm_link')}</Link>}
          </p>
        </div>

        <FormButton
          id="pe-save"
          onClick={handleSave}
          disabled={saving || !fullName.trim()}
          busy={saving}
          missing={!saving && !fullName.trim() ? t('web.save_missing_name', { defaultValue: 'Escribe tu nombre para guardar.' }) : null}
          style={{ marginTop: '0.5rem' }}
        >
          {saving ? t('web.saving', { defaultValue: 'Guardando...' }) : t('web.save_changes', { defaultValue: 'Guardar cambios' })}
        </FormButton>
      </div>
    </main>
  );
}
