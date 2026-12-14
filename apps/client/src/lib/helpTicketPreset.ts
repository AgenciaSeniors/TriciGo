import type { TicketCategory } from '@tricigo/types';

/**
 * What the Help screen opens when another screen links to it with `?newTicket=<kind>`.
 * Safety and after-ride reports open a ticket with its subject already written.
 */
export interface HelpTicketPreset {
  category: TicketCategory;
  subjectKey: string;
}

export function helpTicketPreset(param: string | string[] | undefined): HelpTicketPreset | null {
  if (param === 'safety') return { category: 'ride_issue', subjectKey: 'profile.help_safety_subject' };
  if (param === 'ride_issue') return { category: 'ride_issue', subjectKey: 'profile.help_ride_issue_subject' };
  if (param === 'lost_item') return { category: 'ride_issue', subjectKey: 'profile.help_lost_item_subject' };
  return null;
}
