'use client';

// The account's support tickets on /support: the list and the "new ticket"
// form, which a link can open with a category and a ride (TG-18, point 8). It
// needs the session, so it is a client component; the help around it (H1, the
// contact with the support WhatsApp, the questions) is SupportHelp, which is in
// the HTML without a session (TG-48).

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { getSupabaseClient, supportService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { TicketCategory } from '@tricigo/types';
import { FormButton, FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeleton, WebSkeletonRows } from '@/components/WebSkeleton';
import { TicketBadge, useTicketText } from '@/components/support/ticketText';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Fields, SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Card, Group, List, Row } from '@/components/ui/Group';
import { Icon } from '@/components/ui/Icon';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { loginHref } from '@/lib/loginReturn';
import { formatProfileDate } from '@/lib/profileDate';
import { readSupportReportRequest, SUPPORT_FORM_CATEGORIES, type SupportReportRequest } from '@/lib/supportReport';
import { useRead } from '@/lib/useRead';
import { useSession } from '@/lib/useSession';

export default function SupportTickets() {
  const { t } = useTranslation('web');
  const { session, retry, retrying } = useSession();
  // What the URL asked for (/support?category=…&ride=…, TG-18 point 8), read once in the browser.
  const [request, setRequest] = useState<SupportReportRequest | null>(null);
  useEffect(() => { setRequest(readSupportReportRequest(window.location.search)); }, []);

  // Another account starts with nothing of the previous one: no list, no draft.
  if (session.state === 'in') return <AccountTickets key={session.userId} userId={session.userId} request={request} />;

  const title = t('support.tickets_title');
  // The server's HTML and the first render in the browser: the session is not
  // known yet. A placeholder the size of the sign-in card, with no text, so the
  // help below does not jump and nothing says "Cargando" to a crawler.
  if (session.state === 'checking') return <Group title={title}><WebSkeleton height="86px" rounded="16px" /></Group>;
  // A session that could not be renewed without a connection is not a visitor: the login could not open it either.
  if (session.state === 'unreachable') {
    return (
      <Group title={title}>
        <WebErrorState compact title={t('account.tickets_load_error')} onRetry={retry} retrying={retrying} />
      </Group>
    );
  }
  return (
    <Group title={title}>
      <CardMessage
        action={
          <ButtonLink look="primary" small href={loginHref(request ? `/support${window.location.search}` : '/support')}>
            {t('support.login_link')}
          </ButtonLink>
        }
      >
        {t('support.login_prompt')}
      </CardMessage>
    </Group>
  );
}

function AccountTickets({ userId, request }: { userId: string; request: SupportReportRequest | null }) {
  const { t, i18n } = useTranslation('web');
  const { categoryOf } = useTicketText();
  // Support answers and changes the status: read again when the person comes back.
  const tickets = useRead(userId, (id) => supportService.getUserTickets(id), { refresh: true });
  // Closed, the form stays on the page, hidden: closing it by mistake keeps what was written.
  const [form, setForm] = useState<'never' | 'open' | 'closed'>('never');
  const writing = form === 'open';
  const [sent, setSent] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  // A link that asks for the form (the safety centre's "Reportar un problema") opens it.
  useEffect(() => { if (request) setForm('open'); }, [request]);

  let list: ReactNode;
  if (tickets.failed) {
    list = <WebErrorState compact title={t('account.tickets_load_error')} onRetry={tickets.reload} retrying={tickets.busy} />;
  } else if (!tickets.data) {
    list = <WebSkeletonRows count={2} />;
  } else if (tickets.data.length === 0) {
    list = <CardMessage>{t('support.empty_title')}. {t('support.empty_desc')}.</CardMessage>;
  } else {
    list = (
      <List>
        {tickets.data.map((ticket) => (
          <Row
            key={ticket.id}
            icon="ticket"
            href={`/support/${ticket.id}`}
            title={ticket.subject}
            detail={`${categoryOf(ticket.category)} · ${formatProfileDate(ticket.created_at, i18n.language)}`}
            state={<TicketBadge status={ticket.status} />}
          />
        ))}
      </List>
    );
  }

  return (
    <Group
      title={t('support.tickets_title')}
      action={
        <Button
          ref={toggle}
          small
          aria-expanded={writing}
          onClick={() => { setSent(false); setForm(writing ? 'closed' : 'open'); }}
        >
          {!writing && <Icon name="plus" size={18} />}
          {writing ? t('support.cancel') : t('support.new_ticket')}
        </Button>
      }
    >
      <div className={styles.stack}>
        {form !== 'never' && <div hidden={!writing}>
          <NewTicket
            userId={userId}
            request={request}
            onSent={(ticket) => {
              tickets.change((now) => [ticket, ...now.filter((other) => other.id !== ticket.id)]);
              setForm('closed');
              setSent(true);
              // The button that had the focus left with the form.
              toggle.current?.focus();
            }}
          />
        </div>}
        {sent && <FormMessage tone="success">{t('account.ticket_sent')}</FormMessage>}
        {list}
      </div>
    </Group>
  );
}

type Ticket = Awaited<ReturnType<typeof supportService.createTicket>>;

function NewTicket({ userId, request, onSent }: {
  userId: string;
  request: SupportReportRequest | null;
  onSent: (ticket: Ticket) => void;
}) {
  const { t } = useTranslation('web');
  const { categoryOf } = useTicketText();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<TicketCategory>('ride_issue');
  // The ride the ticket goes with: only once the server showed it is the rider's.
  const [rideId, setRideId] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle');
  const sending = useRef(false);

  // The ride of the link goes with the ticket when the rider can read it as
  // theirs. The server checks it again when the ticket is created (00653).
  useEffect(() => {
    if (!request) return;
    setCategory(request.category);
    if (!request.rideId) return;
    let cancelled = false;
    getSupabaseClient()
      .from('rides')
      .select('id')
      .eq('id', request.rideId)
      .eq('customer_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data?.id === request.rideId) setRideId(request.rideId);
      }, () => { /* without the ride, the ticket still goes */ });
    return () => { cancelled = true; };
  }, [userId, request]);

  const ready = subject.trim() !== '' && description.trim() !== '';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || sending.current) return;
    sending.current = true;
    setState('sending');
    try {
      const ticket = await supportService.createTicket({
        user_id: userId,
        ...(rideId ? { ride_id: rideId } : {}),
        category,
        subject: subject.trim(),
        description: description.trim(),
      });
      setSubject('');
      setDescription('');
      setRideId(null);
      setState('idle');
      onSent(ticket);
    } catch (err) {
      console.error('Could not create the ticket:', err);
      setState('failed');
    } finally {
      sending.current = false;
    }
  }

  return (
    <Card padded>
      <form onSubmit={submit} noValidate>
        <Fields>
          {rideId && <p className={styles.text}>{t('support.ride_attached')}</p>}
          <SelectField
            id="ticket-category"
            label={t('support.category_label')}
            value={category}
            onChange={(e) => setCategory(e.target.value as TicketCategory)}
          >
            {SUPPORT_FORM_CATEGORIES.map((value) => <option key={value} value={value}>{categoryOf(value)}</option>)}
          </SelectField>
          <TextField
            id="ticket-subject"
            label={t('support.subject_label')}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={t('support.subject_placeholder')}
            // As the app's help. createTicket refuses more than 500: the field must
            // never build a ticket the service rejects.
            maxLength={100}
          />
          <TextArea
            id="ticket-description"
            label={t('support.description_label')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('support.description_placeholder')}
            // The ceiling of createTicketSchema.
            maxLength={5000}
          />
          <div>
            <FormButton
              id="ticket-submit"
              type="submit"
              disabled={!ready}
              missing={t('account.ticket_missing')}
              busy={state === 'sending'}
            >
              {state === 'sending' ? t('support.submitting') : t('support.submit')}
            </FormButton>
            {state === 'failed' && <FormMessage tone="error">{t('account.ticket_failed')}</FormMessage>}
          </div>
        </Fields>
      </form>
    </Card>
  );
}
