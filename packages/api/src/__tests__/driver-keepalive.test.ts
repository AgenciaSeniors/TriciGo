// ============================================================
// TriciGo — the driver app's answer to the silent keepalive nudge (00693)
//
// When the phone stops the driver app, the server sends a data-only push after 5 minutes without
// a heartbeat. The woken app answers with driver_keepalive: the heartbeat, plus the position when
// it could read one. Before 00693 is applied the RPC does not exist (PGRST202): a plain heartbeat
// still keeps the driver online.
// ============================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
const mockGetSession = vi.fn();

vi.mock('../client', () => ({
  getSupabaseClient: () => ({
    auth: { getSession: mockGetSession },
    from: vi.fn(),
    rpc: mockRpc,
  }),
}));

vi.mock('@tricigo/utils', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../services/_storage-upload', () => ({ uploadFileFromUri: vi.fn() }));
vi.mock('../services/notification.service', () => ({
  notificationService: { notifyUser: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../services/exchange-rate.service', () => ({ exchangeRateService: {} }));

const { driverService } = await import('../services/driver.service');

beforeEach(() => {
  mockRpc.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ data: { session: { access_token: 'jwt' } }, error: null });
  mockRpc.mockResolvedValue({ data: { ok: true }, error: null });
});

describe('driverService.answerKeepalive', () => {
  it('sends the position with the answer when it has one', async () => {
    await driverService.answerKeepalive('dp-1', { latitude: 23.1352, longitude: -82.3597 });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('driver_keepalive', {
      p_driver_id: 'dp-1',
      p_latitude: 23.1352,
      p_longitude: -82.3597,
    });
  });

  it('answers without a position when it has none', async () => {
    await driverService.answerKeepalive('dp-1', null);
    expect(mockRpc).toHaveBeenCalledWith('driver_keepalive', {
      p_driver_id: 'dp-1',
      p_latitude: null,
      p_longitude: null,
    });
  });

  it('falls back to a plain heartbeat while the server does not have driver_keepalive', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    await driverService.answerKeepalive('dp-1', null);
    expect(mockRpc).toHaveBeenNthCalledWith(2, 'driver_heartbeat', { p_driver_id: 'dp-1' });
  });

  it('reports any other error', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'Forbidden' } });
    await expect(driverService.answerKeepalive('dp-1', null)).rejects.toThrow('Forbidden');
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    await driverService.answerKeepalive('dp-1', null);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
