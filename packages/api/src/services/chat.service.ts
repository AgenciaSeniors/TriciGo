// ============================================================
// TriciGo — Chat Service (in-ride messaging)
// ============================================================

import { getSupabaseClient } from '../client';
import type { ChatMessage } from '@tricigo/types';
import { realtimeStatusLogger } from './_realtime-status';
import { validate, sendMessageSchema } from '../schemas';
import { AppError } from '../errors';

/**
 * Whether a failed send should be dropped instead of queued for retry: the
 * ride's chat closed, the message is too long, it did not pass validation, or
 * the database cannot store it (22: an invalid value, 23: a constraint).
 * Retrying gives the same answer, so the offline queues would hold it forever.
 */
export function isFinalChatSendError(err: unknown): boolean {
  if (err instanceof AppError) {
    return err.code === 'CHAT_CLOSED' || err.code === 'CHAT_MESSAGE_LENGTH' || err.code === 'VALIDATION_ERROR';
  }
  if (err instanceof Error && err.message.startsWith('Validation error')) return true;
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^2[23][0-9A-Z]{3}$/.test(code);
}

/**
 * A ride's chat for the signed-in person. `open`: it takes messages. `paused`:
 * the ride is looking for a driver, so it can open again. `over`: the ride
 * ended. `not_mine`: they are not the rider or the driver of that ride now.
 */
export type ChatState = 'open' | 'paused' | 'over' | 'not_mine';

/** `mine`: it came back. `waiting`: it still can. `taken`: another driver has it. `over`: it ended. */
export type LeftRideState = 'mine' | 'waiting' | 'taken' | 'over';

const OPEN_CHAT_STATUSES = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];
const ENDED_CHAT_STATUSES = ['completed', 'canceled', 'disputed'];

/** The unique index of 00811: one message per sender and client key. */
const CLIENT_KEY_INDEX = 'ride_messages_sender_client_key';

/** 00811 is not applied yet: PostgREST (or Postgres) does not know the column. */
function isMissingClientKeyColumn(error: { code?: string; message?: string }): boolean {
  return (error.code === 'PGRST204' || error.code === '42703') && !!error.message?.includes('client_key');
}

export const chatService = {
  /**
   * Messages of a ride, oldest first.
   *
   * `limit` caps it to the most recent N (still returned oldest-first, so the
   * caller renders them in order). The chat screen polls this every 8s and the
   * unread badge used to as well; pulling an unbounded thread on a timer is
   * fine at two messages and wasteful at two hundred.
   */
  async getMessages(rideId: string, limit?: number): Promise<ChatMessage[]> {
    const supabase = getSupabaseClient();

    if (limit != null) {
      // Newest-first + limit, then flip: taking the LAST N needs the sort
      // reversed, otherwise a limit would return the oldest N and the chat
      // would appear frozen in the past.
      const { data, error } = await supabase
        .from('ride_messages')
        .select('*')
        .eq('ride_id', rideId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return ((data ?? []) as ChatMessage[]).reverse();
    }

    const { data, error } = await supabase
      .from('ride_messages')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as ChatMessage[];
  },

  /**
   * How many messages in this ride were sent TO me and are still unread.
   *
   * A `count`/`head` query — no rows cross the wire. The badge used to fetch
   * the whole thread every 12s just to compute a number.
   */
  async getUnreadCount(rideId: string, myUserId: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { count, error } = await supabase
      .from('ride_messages')
      .select('id', { count: 'exact', head: true })
      .eq('ride_id', rideId)
      .neq('sender_id', myUserId)
      .is('read_at', null);
    if (error) throw error;
    return count ?? 0;
  },

  /**
   * Mark every message this user RECEIVED in this ride as read (00516).
   *
   * Goes through the `mark_ride_messages_read` RPC because ride_messages has
   * no UPDATE policy on purpose — a sent message is immutable, and opening
   * UPDATE for a timestamp would also open `body`. The RPC performs one fixed
   * UPDATE and nothing else.
   *
   * Returns how many were marked. Tolerates the RPC being absent (a build that
   * ships ahead of the migration): the chat simply behaves as it did before,
   * with nothing ever showing as read.
   */
  async markRead(rideId: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.rpc('mark_ride_messages_read', {
      p_ride_id: rideId,
    });
    if (error) {
      // 42883 = undefined_function — migration 00516 not applied yet.
      if (error.code === '42883' || /function.*does not exist/i.test(error.message)) {
        return 0;
      }
      throw error;
    }
    return typeof data === 'number' ? data : 0;
  },

  /**
   * Send a message. With `clientKey` (the id of the bubble on the device) the
   * server saves it once: when the answer to an earlier send was lost, sending
   * it again returns the message that is already there.
   */
  async sendMessage(
    rideId: string,
    senderId: string,
    body: string,
    clientKey?: string,
  ): Promise<ChatMessage> {
    const valid = validate(sendMessageSchema, { rideId, senderId, body, clientKey });
    const supabase = getSupabaseClient();
    const row = { ride_id: valid.rideId, sender_id: valid.senderId, body: valid.body };
    const insert = (values: typeof row & { client_key?: string }) =>
      supabase.from('ride_messages').insert(values).select().single();

    let { data, error } = await insert(valid.clientKey ? { ...row, client_key: valid.clientKey } : row);
    if (error && valid.clientKey && isMissingClientKeyColumn(error)) {
      // Nothing was saved, so sending it without the key cannot repeat it.
      ({ data, error } = await insert(row));
    }
    const readSaved = () => supabase
      .from('ride_messages')
      .select('*')
      .eq('sender_id', valid.senderId)
      .eq('client_key', valid.clientKey ?? '')
      .maybeSingle();
    if (error && valid.clientKey && error.code === '23505' && error.message.includes(CLIENT_KEY_INDEX)) {
      const { data: saved } = await readSaved();
      // It is saved even if it cannot be read back now. The stand-in carries
      // the key, so `addChatMessage` swaps it for the row when that arrives.
      return (saved as ChatMessage | null) ?? {
        ...row,
        id: valid.clientKey,
        client_key: valid.clientKey,
        created_at: new Date().toISOString(),
        read_at: null,
      };
    }
    if (error) {
      // 00653: the chat closes when the ride ends, and a message is at most
      // 1000 characters. The server's message is a sentence for the user.
      if (error.details === 'chat_closed' && error.message) {
        // The guard answers before the key does, so a message whose answer was lost looks refused
        // once the ride ended. The rider can still read it. A driver cannot (00295).
        if (valid.clientKey) {
          const { data: saved, error: unread } = await readSaved();
          if (unread) throw unread;
          if (saved) return saved as ChatMessage;
        }
        throw new AppError(error.message, 'CHAT_CLOSED', 409);
      }
      if (error.details === 'chat_message_length' && error.message) {
        throw new AppError(error.message, 'CHAT_MESSAGE_LENGTH', 400);
      }
      throw error;
    }
    return data as ChatMessage;
  },

  /**
   * What the server knows of a ride's chat, from the function its own guard uses
   * to refuse a message (00653). Throws when it did not say.
   */
  async getChatState(rideId: string): Promise<ChatState> {
    const { data, error } = await getSupabaseClient().rpc('_ride_context_for_caller', { p_ride_id: rideId });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Unexpected answer about the ride of a chat');
    const status = (data[0] as { ride_status?: string } | undefined)?.ride_status;
    if (!status) return 'not_mine';
    if (ENDED_CHAT_STATUSES.includes(status)) return 'over';
    return OPEN_CHAT_STATUSES.includes(status) ? 'open' : 'paused';
  },

  /**
   * What became of a ride that is `not_mine` (00858). A driver released by silence can still get
   * his back, so only `taken` and `over` are final. Null when the server has nothing to tell this
   * person. Throws when it did not say, also before the migration.
   */
  async getLeftRideState(rideId: string): Promise<LeftRideState | null> {
    const { data, error } = await getSupabaseClient().rpc('get_left_ride_state', { p_ride_id: rideId });
    if (error) throw error;
    return (data as LeftRideState | null) ?? null;
  },

  /** The message saved under a bubble's id, or null. Throws when it could not be read. */
  async getMessageByKey(senderId: string, clientKey: string): Promise<ChatMessage | null> {
    const { data, error } = await getSupabaseClient()
      .from('ride_messages')
      .select('*')
      .eq('sender_id', senderId)
      .eq('client_key', clientKey)
      .maybeSingle();
    if (error) throw error;
    return data as ChatMessage | null;
  },

  subscribeToMessages(
    rideId: string,
    onMessage: (msg: ChatMessage) => void,
  ) {
    const supabase = getSupabaseClient();
    return supabase
      .channel(`chat:${rideId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'ride_messages',
          filter: `ride_id=eq.${rideId}`,
        },
        (payload) => {
          onMessage(payload.new as ChatMessage);
        },
      )
      .subscribe(realtimeStatusLogger('chat_messages'));
  },

  // ==================== TYPING INDICATOR ====================

  /**
   * Subscribe to typing events — and, optionally, to presence.
   *
   * Both ride on the SAME ephemeral channel on purpose. A third channel per
   * open chat screen is exactly the connection pressure BUG-277 was about
   * (OkHttp maxRequestsPerHost), and presence needs no more than a channel
   * that is already subscribed.
   *
   * `onPresence` reports whether the OTHER party currently has this chat
   * open — not whether they are online in the app. Anything the UI says
   * about it has to be worded that narrowly, or it is a guess dressed up as
   * a fact.
   *
   * The channel is PRIVATE (00626): realtime.messages lets only the ride's
   * customer and driver join it. On a public channel anyone holding the ride
   * id could see who has the chat open and fake typing. A private and a public
   * channel with the same name never reach each other, so an older build on
   * the public one and a newer build on this one do not see each other type.
   *
   * Returns the channel so the caller can unsubscribe.
   */
  subscribeToTyping(
    rideId: string,
    myUserId: string,
    onTyping: (userId: string) => void,
    onPresence?: (otherPartyPresent: boolean) => void,
  ) {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`typing:${rideId}`, { config: { private: true, presence: { key: myUserId } } })
      .on('broadcast', { event: 'typing' }, (payload) => {
        const senderId = payload.payload?.user_id as string | undefined;
        if (senderId && senderId !== myUserId) {
          onTyping(senderId);
        }
      });

    if (onPresence) {
      const report = () => {
        const keys = Object.keys(channel.presenceState() ?? {});
        onPresence(keys.some((k) => k !== myUserId));
      };
      channel
        .on('presence', { event: 'sync' }, report)
        .on('presence', { event: 'join' }, report)
        .on('presence', { event: 'leave' }, report);
    }

    const log = realtimeStatusLogger('chat_typing');
    // Attach the user's JWT to the socket first: a private join without it is
    // refused. If the screen already left (unsubscribe drops the channel from
    // getChannels()), joining now would leave it open for nobody.
    supabase.realtime
      .setAuth()
      .then(() => {
        if (!supabase.getChannels().includes(channel)) return;
        channel.subscribe((status, err) => {
          log(status, err);
          // track() only works once the socket is joined; announcing earlier is
          // a silent no-op and the other side never sees us.
          if (onPresence && status === 'SUBSCRIBED') {
            void channel.track({ user_id: myUserId });
          }
        });
      })
      .catch(() => { /* best-effort: the typing indicator is supplementary */ });

    return channel;
  },

  /**
   * Broadcast a typing event for the current user.
   * Reuses the chat screen's channel, or creates a short-lived private one.
   */
  broadcastTyping(rideId: string, userId: string) {
    const supabase = getSupabaseClient();
    const channelName = `typing:${rideId}`;

    // Try to find an existing channel, otherwise create one. Until it joins,
    // send() goes over REST with the channel's private flag and the user's JWT.
    const channels = supabase.getChannels();
    let channel = channels.find((c) => c.topic === `realtime:${channelName}`);

    if (!channel) {
      const created = supabase.channel(channelName, { config: { private: true } });
      channel = created;
      supabase.realtime
        .setAuth()
        .then(() => {
          if (supabase.getChannels().includes(created)) created.subscribe();
        })
        .catch(() => { /* best-effort */ });
    }

    channel.send({
      type: 'broadcast',
      event: 'typing',
      payload: { user_id: userId },
    });
  },
};
