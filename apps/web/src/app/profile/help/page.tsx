'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { HelpTopics } from '@/components/HelpTopics';
import { SupportContact } from '@/components/SupportContact';
import { AccountPage } from '@/components/ui/AccountPage';
import { Group, Row } from '@/components/ui/Group';
import { useProfileHelpTopics } from '@/lib/support-faq';

/**
 * Help inside the account (TG-18): search a question, open its answer and, when
 * no answer helps, reach a person. The guard of /profile opens it for anybody,
 * also without a session or a connection (OPEN_PAGES in ProfileGuard).
 */
export default function HelpPage() {
  const { t } = useTranslation('web');
  const topics = useProfileHelpTopics();
  return (
    <AccountPage title={t('help.title')} lead={t('help.lead')}>
      <Group title={t('help.faq_title')}>
        <HelpTopics topics={topics} contactHref="#contacto" />
      </Group>
      <SupportContact
        id="contacto"
        title={t('help.contact_title')}
        rows={<Row icon="ticket" title={t('help.contact_ticket')} detail={t('help.contact_ticket_desc')} href="/support?category=other" />}
      />
    </AccountPage>
  );
}
