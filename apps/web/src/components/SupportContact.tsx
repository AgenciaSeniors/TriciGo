'use client';

import type { ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { SUPPORT_EMAIL } from '@/lib/contact';
import { useSupportWhatsApp } from '@/lib/useSupportPhone';
import { Group, List, Row } from './ui/Group';

/** The support address as a row: enlarged text wraps before the domain and not inside a word. */
export function SupportMailRow() {
  const { t } = useTranslation('web');
  const [name, domain] = SUPPORT_EMAIL.split('@');
  return (
    <Row
      icon="mail"
      title={t('support.contact_email_label')}
      detail={<>{`${name}@`}<wbr />{domain}</>}
      href={`mailto:${SUPPORT_EMAIL}`}
    />
  );
}

/**
 * How to reach a person (TG-18), the same on Help and on Support, also without
 * a session: whoever cannot sign in (a login code that does not arrive) can
 * still write. `rows` go first: a ticket, where the page can open one.
 */
export function SupportContact({ id, title, note, rows, more }: {
  id: string;
  title: string;
  note?: string;
  rows?: ReactNode;
  /** A last row, after every channel. */
  more?: ReactNode;
}) {
  const { t } = useTranslation('web');
  const whatsApp = useSupportWhatsApp();
  return (
    <Group id={id} title={title} note={note}>
      <List>
        {rows}
        <Row icon="chat" title="WhatsApp" detail={t('support.contact_whatsapp_desc')} href={whatsApp} newTab />
        <SupportMailRow />
        {more}
      </List>
    </Group>
  );
}
