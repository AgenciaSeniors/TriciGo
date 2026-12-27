'use client';

// Page behind "Date de baja aquí" in the marketing e-mails: the campaigns and win_back (TG-3). How the
// link of the e-mail travels, and why only the button changes anything: lib/signedEmailLink.ts. The
// button calls the marketing-unsubscribe Edge Function, which checks the token and records the no.
// There is no way back from here on purpose: the setting of the profile is the one that turns it on.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { Badge, CheckIcon, EmailLinkCard, Heading, MailIcon, PrimaryButton, Text, linkStyle } from '@/components/EmailLinkCard';
import { SUPPORT_EMAIL } from '@/lib/contact';
import { callWithEmailLink, takeSignedEmailLink, type SignedEmailLink } from '@/lib/signedEmailLink';

type View = 'loading' | 'ready' | 'done' | 'bad_link' | 'network' | 'failed';

export default function MarketingOptOutPage() {
  const { t } = useTranslation('web');
  const [view, setView] = useState<View>('loading');
  const [busy, setBusy] = useState(false);
  const linkRef = useRef<SignedEmailLink | null>(null);
  const readRef = useRef(false);
  /** The name of the setting, as the profile shows it. */
  const setting = t('common:profile.marketing_settings_title');

  useEffect(() => {
    // StrictMode runs effects twice in development: read the link once.
    if (readRef.current) return;
    readRef.current = true;
    linkRef.current = takeSignedEmailLink();
    setView(linkRef.current ? 'ready' : 'bad_link');
  }, []);

  async function optOut() {
    const link = linkRef.current;
    if (!link || busy) return;
    setBusy(true);
    const answer = await callWithEmailLink('marketing-unsubscribe', link);
    setBusy(false);
    if (answer.ok) setView('done');
    else setView(answer.reason === 'bad_link' || answer.reason === 'network' ? answer.reason : 'failed');
  }

  const button = (label: string) => (
    <PrimaryButton busyLabel={t('email_optout.saving')} busy={busy} disabled={busy} onClick={() => void optOut()}>
      {label}
    </PrimaryButton>
  );
  const warning = (
    <Badge tone="warning">
      <span aria-hidden="true" style={{ fontSize: '1.5rem', fontWeight: 800, lineHeight: 1 }}>!</span>
    </Badge>
  );
  const support = <a href={`mailto:${SUPPORT_EMAIL}`} style={linkStyle}>{SUPPORT_EMAIL}</a>;

  return (
    <EmailLinkCard eyebrow={setting}>
      {view === 'loading' && <Heading>{t('email_optout.loading')}</Heading>}
      {view === 'ready' && (
        <>
          <Badge tone="brand"><MailIcon /></Badge>
          <Heading>{t('email_optout.title')}</Heading>
          <Text>{t('email_optout.desc')}</Text>
          {button(t('email_optout.confirm'))}
        </>
      )}
      {view === 'done' && (
        <>
          <Badge tone="success"><CheckIcon /></Badge>
          <Heading>{t('email_optout.done_title')}</Heading>
          <Text>{t('email_optout.done_desc', { setting })}</Text>
        </>
      )}
      {view === 'bad_link' && (
        <>
          {warning}
          <Heading>{t('email_optout.bad_link_title')}</Heading>
          <Text>{t('email_optout.bad_link_desc', { setting })} {support}</Text>
        </>
      )}
      {view === 'network' && (
        <>
          {warning}
          <Heading>{t('email_optout.network_title')}</Heading>
          <Text>{t('email_optout.network_desc')}</Text>
          {button(t('email_optout.retry'))}
        </>
      )}
      {view === 'failed' && (
        <>
          {warning}
          <Heading>{t('email_optout.failed_title')}</Heading>
          <Text>{t('email_optout.failed_desc')} {support}</Text>
          {button(t('email_optout.retry'))}
        </>
      )}
    </EmailLinkCard>
  );
}
