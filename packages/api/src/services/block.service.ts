// ============================================================
// TriciGo — Block Service (Apple Guideline 1.2 UGC moderation)
// ============================================================
//
// Peer-to-peer mutual block ("no rematch"). The mutual effect lives in
// dispatch_ride (migration 00437); these are thin wrappers over the RPCs.

import type { BlockedUser } from '@tricigo/types';
import { getSupabaseClient } from '../client';

export const blockService = {
  /** Block another user. Idempotent server-side. Throws so the UI can confirm. */
  async blockUser(blockedUserId: string, reason?: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('block_user', {
      p_blocked_id: blockedUserId,
      p_reason: reason ?? null,
    });
    if (error) throw error;
  },

  /** Remove a block the caller created. */
  async unblockUser(blockedUserId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.rpc('unblock_user', {
      p_blocked_id: blockedUserId,
    });
    if (error) throw error;
  },

  /**
   * The caller's block list (with name + avatar resolved).
   *
   * Only a missing RPC (PGRST202, migration 00436 not applied) reads as an
   * empty list. Any other failure throws: the screens show an error with a
   * retry, instead of "you haven't blocked anyone" to a person who has.
   */
  async getBlockedUsers(): Promise<BlockedUser[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('get_blocked_users');
    if (error) {
      if (error.code === 'PGRST202') return [];
      throw error;
    }
    return (data ?? []) as BlockedUser[];
  },
};
