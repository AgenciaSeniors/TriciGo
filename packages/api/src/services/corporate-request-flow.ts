// TG-273: what the three company request forms do with a request id.
//
//   recover(owner)  on mount: if the owner has a stored id that already
//                   produced an account (a response lost after commit),
//                   returns it so the form shows the success state instead of
//                   offering the form again. Null when there is nothing to
//                   recover or the lookup cannot answer (the id stays: a send
//                   with it is still a replay).
//   submit(owner,…) claims the owner's id (created and stored before the
//                   first network call, reused on every retry), sends it with
//                   the fields, and on a key conflict (same id, other fields)
//                   shows the request the server already has. Never picks a
//                   new id on an error.
//   confirm(…)      drops the id once the user has seen the success state.
//
// The form keeps one in-flight promise for double taps.
import { CORPORATE_REQUEST_KEY_CONFLICT, corporateService } from './corporate.service';
import type { CorporateRequestKeys } from './corporate-request-key';

type SubmitParams = Omit<Parameters<typeof corporateService.submitClientRequest>[0], 'request_id' | 'created_by'>;

export interface CorporateRequestOutcome {
  requestId: string;
  accountId: string;
}

export function corporateRequestFlow(keys: CorporateRequestKeys) {
  return {
    async recover(ownerId: string): Promise<CorporateRequestOutcome | null> {
      const requestId = await keys.peek(ownerId);
      if (!requestId) return null;
      try {
        const receipt = await corporateService.findClientRequestByKey(requestId);
        return receipt ? { requestId, accountId: receipt.account_id } : null;
      } catch {
        return null;
      }
    },

    async submit(ownerId: string, params: SubmitParams): Promise<CorporateRequestOutcome> {
      const requestId = await keys.claim(ownerId);
      try {
        const account = await corporateService.submitClientRequest({ ...params, created_by: ownerId, request_id: requestId });
        return { requestId, accountId: account.id };
      } catch (err) {
        if ((err as { code?: string } | null)?.code === CORPORATE_REQUEST_KEY_CONFLICT) {
          const receipt = await corporateService.findClientRequestByKey(requestId).catch(() => null);
          if (receipt) return { requestId, accountId: receipt.account_id };
        }
        throw err;
      }
    },

    async confirm(ownerId: string, outcome: CorporateRequestOutcome): Promise<void> {
      await keys.clear(ownerId, outcome.requestId);
    },
  };
}

export type CorporateRequestFlow = ReturnType<typeof corporateRequestFlow>;
