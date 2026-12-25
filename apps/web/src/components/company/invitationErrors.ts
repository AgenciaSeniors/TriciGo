import { AppError } from '@tricigo/api';

/** What the server refuses about an invitation (00842), by its code. */
const REFUSALS: Record<string, { textKey: string; field?: true }> = {
  CORPORATE_NOT_ADMIN: { textKey: 'business_people.error.not_admin' },
  CORPORATE_NOT_APPROVED: { textKey: 'business_people.error.not_approved' },
  CORPORATE_ALREADY_MEMBER: { textKey: 'business_people.error.member', field: true },
  CORPORATE_INVITATION_PHONE: { textKey: 'business_people.error.phone', field: true },
  CORPORATE_INVITATION_PENDING: { textKey: 'business_people.error.pending', field: true },
  CORPORATE_INVITATION_PHONE_LIMIT: { textKey: 'business_people.error.phone_limit', field: true },
  CORPORATE_INVITATION_DAY_LIMIT: { textKey: 'business_people.error.day_limit' },
  CORPORATE_INVITATION_ACCEPTED: { textKey: 'business_people.error.accepted' },
  CORPORATE_INVITATION_CANCELED: { textKey: 'business_people.error.canceled' },
  CORPORATE_INVITATION_EXPIRED: { textKey: 'business_people.error.expired' },
  CORPORATE_INVITATION_NOT_FOUND: { textKey: 'business_people.error.not_yours' },
  CORPORATE_INVITATION_ANSWERED: { textKey: 'business_people.error.answered' },
  CORPORATE_INVITATION_CLOSED: { textKey: 'business_people.error.closed' },
};

/** The text of a refusal, or of anything else that failed. */
export function invitationError(err: unknown): { textKey: string; field: boolean } {
  const known = err instanceof AppError ? REFUSALS[err.code] : undefined;
  return { textKey: known?.textKey ?? 'business_people.error.generic', field: known?.field ?? false };
}

/** Nothing else can be done with the invitation: it leaves the page. */
export const isInvitationOver = (err: unknown): boolean => err instanceof AppError
  && ['CORPORATE_INVITATION_ACCEPTED', 'CORPORATE_INVITATION_CANCELED', 'CORPORATE_INVITATION_EXPIRED', 'CORPORATE_INVITATION_NOT_FOUND', 'CORPORATE_INVITATION_ANSWERED'].includes(err.code);
