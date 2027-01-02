'use client';

// The help and the contact of /support (TG-48), with the account's tickets
// (SupportTickets) between them. Every text goes through the web i18n (es, en,
// pt). i18n is initialised at module load (providers.tsx), so the server renders
// this in Spanish, the default, and the visitor's saved language applies after
// mount: the help and the contact are in the HTML the server sends, also without
// a session.

import { useTranslation } from '@tricigo/i18n/web';
import { ChapterGuide } from '@/components/ChapterGuide';
import { HelpTopics } from '@/components/HelpTopics';
import { SupportContact } from '@/components/SupportContact';
import { AccountPage } from '@/components/ui/AccountPage';
import { Group, Row } from '@/components/ui/Group';
import { useSupportTopics } from '@/lib/support-faq';
import SupportTickets from './SupportTickets';

export default function SupportHelp() {
  const { t } = useTranslation('web');
  const topics = useSupportTopics();
  return (
    // Public page: no way back to a profile the visitor may not have. The contact
    // goes first and once; a search without an answer leads back to it.
    <AccountPage title={t('support.title')} lead={t('support.subtitle')} back={null}>
      <SupportContact
        id="contacto"
        title={t('support.contact_title')}
        note={t('support.contact_intro')}
        more={<Row icon="info" title={t('support.contact_page_link')} href="/contact" />}
      />
      <SupportTickets />
      <ChapterGuide topic="safe" />
      <Group title={t('support.faq_title')}>
        <HelpTopics topics={topics} contactHref="#contacto" native />
      </Group>
    </AccountPage>
  );
}
