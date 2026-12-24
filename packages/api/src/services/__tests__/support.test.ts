import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { TicketCategory } from '@tricigo/types';
import { UUID } from './helpers/mockSupabase';

// Mock the Supabase client
const mockFrom = vi.fn();
const mockSupabase = { from: mockFrom };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { supportService } from '../support.service';
import { ValidationError } from '../../errors';

describe('supportService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==================== createTicket ====================
  describe('createTicket', () => {
    // 'payment_issue' is the real TicketCategory for a billing complaint (it is
    // what the client/driver/web help screens offer). The previous 'billing'
    // belonged to no taxonomy at all and only compiled because of an `as any`.
    it('inserts ticket and returns it', async () => {
      const mockTicket = {
        id: 't-1',
        user_id: UUID.USER_1,
        category: 'payment_issue',
        subject: 'Charge issue',
      };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockTicket, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await supportService.createTicket({
        user_id: UUID.USER_1,
        category: 'payment_issue',
        subject: 'Charge issue',
        description: 'I was overcharged',
      });

      expect(mockFrom).toHaveBeenCalledWith('support_tickets');
      expect(mockInsert).toHaveBeenCalledWith({
        user_id: UUID.USER_1,
        ride_id: null,
        category: 'payment_issue',
        subject: 'Charge issue',
        description: 'I was overcharged',
      });
      expect(result).toEqual(mockTicket);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Insert failed', code: '23505' };
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      await expect(
        supportService.createTicket({
          user_id: UUID.USER_1,
          category: 'payment_issue',
          subject: 'Charge issue',
        }),
      ).rejects.toEqual(err);
    });

    // The caller may choose the id: sending the same ticket again does not open another one.
    describe('with an id', () => {
      const ticket = { id: UUID.RIDE_1, user_id: UUID.USER_1, category: 'payment_issue' as const, subject: 'Charge issue' };
      const insertThatFails = (code: string) => {
        const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: null, error: { code, message: 'duplicate key value' } }) }) }));
        mockFrom.mockReturnValueOnce({ insert });
        return insert;
      };
      it('sends it, and brings the ticket that was already there', async () => {
        const insert = insertThatFails('23505');
        const eq = vi.fn(() => ({ single: async () => ({ data: { ...ticket, status: 'open' }, error: null }) }));
        mockFrom.mockReturnValueOnce({ select: () => ({ eq }) });
        await expect(supportService.createTicket(ticket)).resolves.toMatchObject({ id: ticket.id, status: 'open', repeated: true });
        expect(insert).toHaveBeenCalledWith(expect.objectContaining({ id: ticket.id }));
        expect(eq).toHaveBeenCalledWith('id', ticket.id);
      });
      it('any other error is still an error', async () => {
        insertThatFails('42501');
        await expect(supportService.createTicket(ticket)).rejects.toMatchObject({ code: '42501' });
        expect(mockFrom).toHaveBeenCalledTimes(1);
      });
    });

    // createTicket validates with createTicketSchema before touching the DB.
    // `support_tickets.category` is free TEXT with no CHECK constraint, so
    // without this gate a category outside the TicketCategory union would be
    // stored verbatim and every consumer (admin label map, filters) would show
    // it as unknown. The cast is deliberate: the point is an invalid value.
    it('rejects a category outside the TicketCategory union before inserting', async () => {
      const mockInsert = vi.fn();
      mockFrom.mockReturnValue({ insert: mockInsert });

      await expect(
        supportService.createTicket({
          user_id: UUID.USER_1,
          category: 'billing' as unknown as TicketCategory,
          subject: 'Charge issue',
        }),
      ).rejects.toThrow(ValidationError);
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it('rejects a malformed user_id before inserting', async () => {
      const mockInsert = vi.fn();
      mockFrom.mockReturnValue({ insert: mockInsert });

      await expect(
        supportService.createTicket({
          user_id: 'u-1',
          category: 'payment_issue',
          subject: 'Charge issue',
        }),
      ).rejects.toThrow(ValidationError);
      expect(mockInsert).not.toHaveBeenCalled();
    });
  });

  // ==================== getUserTickets ====================
  describe('getUserTickets', () => {
    it('returns tickets for a user', async () => {
      const mockTickets = [
        { id: 't-1', user_id: 'u-1', subject: 'Issue 1' },
        { id: 't-2', user_id: 'u-1', subject: 'Issue 2' },
      ];
      const mockOrder = vi.fn().mockResolvedValue({ data: mockTickets, error: null });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await supportService.getUserTickets('u-1');

      expect(mockFrom).toHaveBeenCalledWith('support_tickets');
      expect(mockSelect).toHaveBeenCalledWith('*');
      expect(mockEq).toHaveBeenCalledWith('user_id', 'u-1');
      expect(mockOrder).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(result).toEqual(mockTickets);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const mockOrder = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(supportService.getUserTickets('u-1')).rejects.toEqual(err);
    });
  });

  // ==================== getAllTickets ====================
  describe('getAllTickets', () => {
    it('returns all tickets with optional status filter', async () => {
      const mockTickets = [
        { id: 't-1', status: 'open' },
        { id: 't-2', status: 'open' },
      ];
      // Chain: from -> select -> order -> limit -> eq -> resolves
      const mockEqStatus = vi.fn().mockResolvedValue({ data: mockTickets, error: null });
      const mockLimit = vi.fn(() => ({ eq: mockEqStatus }));
      const mockOrder = vi.fn(() => ({ limit: mockLimit }));
      const mockSelect = vi.fn(() => ({ order: mockOrder }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await supportService.getAllTickets({ status: 'open' as any, limit: 25 });

      expect(mockFrom).toHaveBeenCalledWith('support_tickets');
      expect(mockSelect).toHaveBeenCalledWith('*, requester:users!support_tickets_user_id_fkey(full_name, phone, email, role)');
      expect(mockOrder).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(mockLimit).toHaveBeenCalledWith(25);
      expect(mockEqStatus).toHaveBeenCalledWith('status', 'open');
      expect(result).toEqual(mockTickets);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      // No status filter: chain is from -> select -> order -> limit -> resolves
      const mockLimit = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockOrder = vi.fn(() => ({ limit: mockLimit }));
      const mockSelect = vi.fn(() => ({ order: mockOrder }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(supportService.getAllTickets()).rejects.toEqual(err);
    });
  });

  // ==================== getTicket ====================
  describe('getTicket', () => {
    it.each([
      [undefined, '*'],
      [{ includeRequester: true }, '*, requester:users!support_tickets_user_id_fkey(full_name, phone, email, role)'],
    ] as const)('returns a single ticket with the requested projection (%j)', async (options, columns) => {
      const mockTicket = { id: 't-1', subject: 'My issue' };
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: mockTicket, error: null });
      const mockEq = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await supportService.getTicket('t-1', options);

      expect(mockFrom).toHaveBeenCalledWith('support_tickets');
      expect(mockSelect).toHaveBeenCalledWith(columns);
      expect(mockEq).toHaveBeenCalledWith('id', 't-1');
      expect(result).toEqual(mockTicket);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockEq = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(supportService.getTicket('t-1')).rejects.toEqual(err);
    });
  });

  // ==================== getMessages ====================
  describe('getMessages', () => {
    it('returns messages for a ticket', async () => {
      const mockMessages = [
        { id: 'm-1', ticket_id: 't-1', message: 'Hello' },
        { id: 'm-2', ticket_id: 't-1', message: 'Reply' },
      ];
      const mockOrder = vi.fn().mockResolvedValue({ data: mockMessages, error: null });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await supportService.getMessages('t-1');

      expect(mockFrom).toHaveBeenCalledWith('ticket_messages');
      expect(mockSelect).toHaveBeenCalledWith('*');
      expect(mockEq).toHaveBeenCalledWith('ticket_id', 't-1');
      expect(mockOrder).toHaveBeenCalledWith('created_at', { ascending: true });
      expect(result).toEqual(mockMessages);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const mockOrder = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(supportService.getMessages('t-1')).rejects.toEqual(err);
    });
  });

  // ==================== sendMessage ====================
  describe('sendMessage', () => {
    it('inserts message and returns it', async () => {
      const mockMessage = {
        id: 'm-1',
        ticket_id: 't-1',
        sender_id: 'u-1',
        message: 'Need help',
        is_admin: false,
      };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockMessage, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await supportService.sendMessage({
        ticket_id: 't-1',
        sender_id: 'u-1',
        message: 'Need help',
      });

      expect(mockFrom).toHaveBeenCalledWith('ticket_messages');
      expect(mockInsert).toHaveBeenCalledWith({
        ticket_id: 't-1',
        sender_id: 'u-1',
        message: 'Need help',
        is_admin: false,
      });
      expect(result).toEqual(mockMessage);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Insert failed', code: '23505' };
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      await expect(
        supportService.sendMessage({
          ticket_id: 't-1',
          sender_id: 'u-1',
          message: 'Help',
        }),
      ).rejects.toEqual(err);
    });
  });

  // ==================== getWhatsAppPhones ====================
  describe('getWhatsAppPhones', () => {
    const BUILT_IN = ['+5355159376', '+5354269290'];

    function configRow(result: { data: unknown; error: unknown }) {
      const maybeSingle = vi.fn().mockResolvedValue(result);
      const eq = vi.fn(() => ({ maybeSingle }));
      const select = vi.fn(() => ({ eq }));
      mockFrom.mockReturnValueOnce({ select });
      return { select, eq };
    }

    it('reads support_whatsapp_phones from platform_config, in order', async () => {
      const { select, eq } = configRow({ data: { value: '+53 5426 9290, +53 5515 9376' }, error: null });

      await expect(supportService.getWhatsAppPhones()).resolves.toEqual(['+5354269290', '+5355159376']);
      expect(mockFrom).toHaveBeenCalledWith('platform_config');
      expect(select).toHaveBeenCalledWith('value');
      expect(eq).toHaveBeenCalledWith('key', 'support_whatsapp_phones');
    });

    it('falls back to the built-in numbers when the key does not exist yet', async () => {
      configRow({ data: null, error: null });
      await expect(supportService.getWhatsAppPhones()).resolves.toEqual(BUILT_IN);
    });

    it('falls back when the value is not a list of phones', async () => {
      configRow({ data: { value: 'pendiente' }, error: null });
      await expect(supportService.getWhatsAppPhones()).resolves.toEqual(BUILT_IN);
    });

    it('falls back when the read fails, so a help screen never loses its numbers', async () => {
      configRow({ data: null, error: { message: 'permission denied', code: '42501' } });
      await expect(supportService.getWhatsAppPhones()).resolves.toEqual(BUILT_IN);
    });

    it('falls back when the client throws (no network)', async () => {
      mockFrom.mockImplementationOnce(() => {
        throw new TypeError('Network request failed');
      });
      await expect(supportService.getWhatsAppPhones()).resolves.toEqual(BUILT_IN);
    });
  });
});
