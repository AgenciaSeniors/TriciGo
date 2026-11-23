import { useCallback, useEffect, useState } from 'react';
import { authService } from '@tricigo/api';
import type { EmailConfirmationStatus } from '@tricigo/types';
import { createLatestLoader } from '@tricigo/utils';
import { useRefreshOnFocus } from './useRefreshOnFocus';

/**
 * Whether the signed-in account's e-mail address is confirmed (00643
 * get_my_email_status), for the "Confirma tu correo" notice. Reloads when the
 * screen regains focus and when the app returns to the foreground, so the notice
 * goes away once the link is opened. Null without a session, or when the status
 * cannot be read (the notice then stays hidden).
 *
 * 00699: the driver app confirms with a code typed in the app (EmailCodeSheet), not
 * with the link. `sendCode()` mails a code to the same address and `verifyCode(code)`
 * confirms it; both throw the server's error (`code`, `attemptsLeft`). `linkSent` is
 * true after a code was sent in this session, or while the server holds a still-valid
 * link sent before this change.
 */
export function useEmailConfirmation(userId: string | null | undefined) {
  const [status, setStatus] = useState<EmailConfirmationStatus | null>(null);
  const [resending, setResending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [loader] = useState(createLatestLoader);

  const refresh = useCallback(() => {
    const key = userId ?? null;
    const ticket = loader.begin(key);
    if (key === null) {
      setStatus(null);
      return;
    }
    // Same account already loading (focus and sign-in fire together on mount).
    if (ticket === null) return;
    authService.getMyEmailStatus().then(
      (next) => {
        if (loader.settle(ticket, key)) setStatus(next);
      },
      () => {
        loader.settle(ticket, key);
      },
    );
  }, [userId, loader]);

  useRefreshOnFocus(refresh);
  // A sign-in or an account switch while the screen stays focused: never show the
  // previous account's address, not even until the new answer arrives.
  useEffect(() => {
    setStatus(null);
    setSentTo(null);
    refresh();
  }, [refresh]);

  const sendCode = useCallback(async (): Promise<void> => {
    const email = status?.status === 'unconfirmed' ? status.email : null;
    if (!email) {
      const e = new Error('no_email') as Error & { code: string };
      e.code = 'no_email';
      throw e;
    }
    setResending(true);
    try {
      await authService.sendEmailCode(email);
      setSentTo(email);
    } finally {
      setResending(false);
    }
  }, [status]);

  const verifyCode = useCallback(async (code: string): Promise<void> => {
    await authService.verifyEmailCode(code);
    loader.reset();
    refresh();
  }, [refresh, loader]);

  const email = status?.email ?? null;
  const linkSent = !!email && (sentTo?.toLowerCase() === email.toLowerCase() || !!status?.linkSentAt);

  return { status, resending, linkSent, sendCode, verifyCode, refresh };
}
