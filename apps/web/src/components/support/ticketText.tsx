'use client';

import { useTranslation } from '@tricigo/i18n/web';
import type { SupportTicket, TicketCategory } from '@tricigo/types';
import { Badge, type BadgeTone } from '@/components/ui/Badge';

/** The keys under support.* of each state. Only the one that waits for the person stands out. */
const STATUS: Record<SupportTicket['status'], { tone: BadgeTone; key: string }> = {
  open: { tone: 'neutral', key: 'status_open' },
  in_progress: { tone: 'orange', key: 'status_in_progress' },
  waiting_user: { tone: 'amber', key: 'status_waiting_you' },
  resolved: { tone: 'green', key: 'status_resolved' },
  closed: { tone: 'neutral', key: 'status_closed' },
};

const CATEGORY: Record<TicketCategory, string> = {
  ride_issue: 'category_ride_issue',
  payment_issue: 'category_payment_issue',
  driver_complaint: 'category_driver_complaint',
  account_issue: 'category_account_issue',
  app_bug: 'category_app_bug',
  passenger_complaint: 'category_other',
  feature_request: 'category_other',
  other: 'category_other',
};

/** The words of a ticket, the same in the list and in the ticket. */
export function useTicketText() {
  const { t } = useTranslation('web');
  return {
    statusOf: (status: SupportTicket['status']) => (STATUS[status] ? t(`support.${STATUS[status].key}`) : status),
    categoryOf: (category: TicketCategory) => t(`support.${CATEGORY[category] ?? CATEGORY.other}`),
  };
}

export function TicketBadge({ status }: { status: SupportTicket['status'] }) {
  const { statusOf } = useTicketText();
  return <Badge tone={STATUS[status]?.tone}>{statusOf(status)}</Badge>;
}
