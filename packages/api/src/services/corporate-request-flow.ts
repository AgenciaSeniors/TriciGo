// TG-273: what a company request form does with its request id.
//
// Each form instance opens one draft (flow.draft(owner)) and keeps it for its
// whole life. The draft holds the request id it adopted or created, and every
// send from that form uses it, even after another tab confirmed the request
// and dropped the stored pointer: a stale form can only replay its own id,
// never start a second company on its own.
//
//   recover()       on mount, before the form is offered: if the owner's
//                   pointer names a request the server already has, returns it
//                   (kind 'recovered', with the server's name and status). Any
//                   stored id is adopted by the draft. 'corrupt' and
//                   'unknown' mean the pointer or the lookup could not answer.
//   submit(params)  claims the id under the owner's lock (once per draft),
//                   sends it with the fields. 'accepted': the server has these
//                   fields. A key conflict (same id, other fields) answers
//                   'conflict' with the request the server kept. Never picks a
//                   new id on an error.
//   confirm(o)      drops the pointer. Only call it once the screen shows o.
//
// Every outcome names the owner it belongs to (ownerId). A result is only for
// that owner: submit() and recover() answer null / 'unknown' when the signed-in
// account is no longer the owner by the time the server answers, and confirm()
// never drops a pointer while another account (or none) is signed in, so the
// pointer stays for the owner to recover later. release() follows the same rule.
//
// The outcome always carries what the server has (name, status), never what
// is typed on the screen: a screen shows the server's version.
import { getSupabaseClient } from '../client';
import { CORPORATE_REQUEST_KEY_CONFLICT, corporateService } from './corporate.service';
import type { CorporateRequestKeys } from './corporate-request-key';

type SubmitParams = Omit<Parameters<typeof corporateService.submitClientRequest>[0], 'request_id' | 'created_by'>;

export interface CorporateRequestOutcome {
  /** The account this request belongs to. A screen shows it only to that account. */
  ownerId: string;
  requestId: string;
  accountId: string;
  /** The request's status on the server: pending, approved or rejected. */
  status: string;
  /** The company name the server has, or null when it did not say. */
  name: string | null;
  /**
   * accepted: the server has exactly the fields this form just sent.
   * recovered: found from the stored pointer; the form did not send it now.
   * conflict: the id was already used with other fields; the server kept the original request.
   */
  kind: 'accepted' | 'recovered' | 'conflict';
}

export type CorporateRequestRecovery =
  | { kind: 'none' }
  | { kind: 'found'; outcome: CorporateRequestOutcome }
  | { kind: 'unknown' }
  | { kind: 'corrupt' };

export interface CorporateRequestDraft {
  readonly ownerId: string;
  /** The id this form sends, once it has one. */
  readonly requestId: string | null;
  recover(): Promise<CorporateRequestRecovery>;
  /** null: the signed-in account is no longer the owner; the pointer is kept for the owner. */
  submit(params: SubmitParams): Promise<CorporateRequestOutcome | null>;
  confirm(outcome: CorporateRequestOutcome): Promise<void>;
  /** The page already shows this account: drop its pointer and start a new intent. */
  release(accountId: string): Promise<void>;
}

/** The account signed in right now, read from the live session. null when none or unreadable. */
export async function corporateRequestSessionUser(): Promise<string | null> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

/** True only while ownerId is the signed-in account. */
export async function isCorporateRequestOwner(ownerId: string): Promise<boolean> {
  return (await corporateRequestSessionUser()) === ownerId;
}

export function corporateRequestFlow(keys: CorporateRequestKeys) {
  // The pointer is the owner's: it is dropped only for an outcome of that
  // owner, while that owner is the one signed in.
  const clearFor = async (ownerId: string, outcome: CorporateRequestOutcome) => {
    if (outcome.ownerId !== ownerId) return;
    if (!(await isCorporateRequestOwner(ownerId))) return;
    await keys.clear(ownerId, outcome.requestId);
  };

  return {
    /** Drops the pointer of an outcome the screen now shows (for the page that shows it, not the form). */
    confirm(ownerId: string, outcome: CorporateRequestOutcome): Promise<void> {
      return clearFor(ownerId, outcome);
    },

    draft(ownerId: string): CorporateRequestDraft {
      let bound: string | null = null;
      let foundAccount: string | null = null;

      const lookup = async (requestId: string) => corporateService.findClientRequestByKey(requestId);

      return {
        ownerId,
        get requestId() {
          return bound;
        },

        async recover() {
          const pointer = await keys.peek(ownerId);
          if (pointer.state === 'corrupt') return { kind: 'corrupt' };
          if (pointer.state === 'unreadable') return { kind: 'unknown' };
          if (pointer.state === 'empty') return { kind: 'none' };
          if (!bound) bound = pointer.id;
          const requestId = pointer.id;
          try {
            const receipt = await lookup(requestId);
            if (!(await isCorporateRequestOwner(ownerId))) return { kind: 'unknown' };
            if (!receipt) return { kind: 'none' };
            foundAccount = receipt.account_id;
            return {
              kind: 'found',
              outcome: { ownerId, requestId, accountId: receipt.account_id, status: receipt.status, name: receipt.name, kind: 'recovered' },
            };
          } catch {
            return { kind: 'unknown' };
          }
        },

        async submit(params) {
          const requestId = await keys.claim(ownerId, bound ?? undefined);
          bound = requestId;
          try {
            const account = await corporateService.submitClientRequest({ ...params, created_by: ownerId, request_id: requestId });
            // A late answer for an owner who is no longer signed in is not a
            // result for whoever is: drop it and keep the pointer for the owner.
            if (!(await isCorporateRequestOwner(ownerId))) return null;
            return {
              ownerId,
              requestId,
              accountId: account.id,
              status: String(account.status ?? 'pending'),
              name: typeof account.name === 'string' ? account.name : null,
              kind: 'accepted',
            };
          } catch (err) {
            if ((err as { code?: string } | null)?.code === CORPORATE_REQUEST_KEY_CONFLICT) {
              const receipt = await lookup(requestId).catch(() => null);
              if (receipt) {
                if (!(await isCorporateRequestOwner(ownerId))) return null;
                return { ownerId, requestId, accountId: receipt.account_id, status: receipt.status, name: receipt.name, kind: 'conflict' };
              }
            }
            throw err;
          }
        },

        async confirm(outcome) {
          await clearFor(ownerId, outcome);
        },

        async release(accountId) {
          if (!bound || foundAccount !== accountId) return;
          // Same rule as confirm(): the pointer and this draft's id stay while
          // another account, or none, is signed in, so the owner still
          // recovers the request when they come back.
          if (!(await isCorporateRequestOwner(ownerId))) return;
          await keys.clear(ownerId, bound);
          bound = null;
          foundAccount = null;
        },
      };
    },
  };
}

export type CorporateRequestFlow = ReturnType<typeof corporateRequestFlow>;
