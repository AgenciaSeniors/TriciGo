'use client';

import type { ReactNode } from 'react';
import { useSupportPhones } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { orderSupportPhones, primarySupportPhone, supportWhatsAppUrl } from '@tricigo/utils';
import { CONTACT_PHONE, SUPPORT_EMAIL } from '@/lib/contact';
import { useSupportPhone } from '@/lib/useSupportPhone';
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
export function SupportContact({ id, title, note, rows, phone, more }: {
  id: string;
  title: string;
  note?: string;
  rows?: ReactNode;
  /** With the phone of /contact. */
  phone?: boolean;
  /** A last row, after every channel. */
  more?: ReactNode;
}) {
  const { t } = useTranslation('web');
  // The operator on shift when the server names one (get_support_contact, 00683)
  // and else the first number of platform_config (00682). Both are public reads.
  const { phone: onShift } = useSupportPhone();
  const configPhones = useSupportPhones();
  const whatsApp = supportWhatsAppUrl(primarySupportPhone(orderSupportPhones(onShift, configPhones)));
  return (
    <Group id={id} title={title} note={note}>
      <List>
        {rows}
        <Row icon="chat" title="WhatsApp" detail={t('support.contact_whatsapp_desc')} href={whatsApp} newTab />
        <SupportMailRow />
        {phone && (
          <Row
            icon="phoneCall"
            title={t('support.contact_phone_label')}
            // Enlarged text wraps between the area code and the number.
            detail={<>{CONTACT_PHONE.slice(0, 5)}<wbr />{CONTACT_PHONE.slice(5)}</>}
            href={`tel:${CONTACT_PHONE}`}
          />
        )}
        {more}
      </List>
    </Group>
  );
}
