import type { CorporateAccount } from '@tricigo/types';

/**
 * Rejecting a company erases its phone and its email (00812). A fleet keeps them, and so does an
 * approved company: a blank contact alone does not say that anybody erased it.
 */
export function contactWasErased(
  account: Pick<CorporateAccount, 'status' | 'contact_phone' | 'contact_email'>, isFleet: boolean,
): boolean {
  return account.status === 'rejected' && !isFleet && !account.contact_phone && !account.contact_email;
}
