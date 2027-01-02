// TG-33 (00880): what the base answers about rides and drivers by province, as the rows of /reports.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { panelMetricPeriod, panelMetricsService, parseProvinceReport, PROVINCE_REPORT_UNAVAILABLE } from '../panel-metrics.service';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc }) }));
beforeEach(() => { rpc.mockReset(); });

const ride = (province: string, requested: number, completed = 0, without_driver = 0) => ({ province, requested, completed, without_driver });
const names = (raw: unknown) => parseProvinceReport(raw).map((r) => `${r.province}:${r.requested}:${r.completed}:${r.withoutDriver}:${r.activeDrivers}`);

describe('the rows of the report by province', () => {
  it('joins the rides (ISO code) and the drivers (option of the profile) of each province, most requested first', () => {
    expect(names({
      rides: [ride('CU-04', 2, 1, 1), ride('CU-03', 40, 20, 9), ride('unknown', 3, 0, 3)],
      drivers: [{ province: 'matanzas', active: 4 }, { province: 'la_habana', active: 427 }, { province: 'holguin', active: 2 }],
    })).toEqual(['CU-03:40:20:9:427', 'CU-04:2:1:1:4', 'CU-11:0:0:0:2', 'unknown:3:0:3:0']);
  });

  it('shows «no province» always and last, also at zero, and counts there the drivers without one', () => {
    expect(names({ rides: [ride('CU-04', 1)], drivers: [] })).toEqual(['CU-04:1:0:0:0', 'unknown:0:0:0:0']);
    expect(names({ rides: [ride('CU-04', 1), ride('unknown', 90)], drivers: [{ province: null, active: 1 }, { province: 'Miami', active: 2 }] }))
      .toEqual(['CU-04:1:0:0:0', 'unknown:90:0:0:3']);
  });

  it('drivers that are not known for the whole period are null, never zero', () => {
    expect(names({ rides: [ride('CU-04', 1)], drivers: null })).toEqual(['CU-04:1:0:0:null', 'unknown:0:0:0:null']);
    expect(names({ rides: [], drivers: null })).toEqual(['unknown:0:0:0:null']);
  });

  it('nobody asked and nobody connected: no rows', () => {
    expect(parseProvinceReport({ rides: [], drivers: [] })).toEqual([]);
  });

  it.each([
    ['nothing', null], ['a list', []], ['no drivers key', { rides: [] }], ['a count as text', { rides: [{ ...ride('CU-04', 1), requested: '1' }], drivers: [] }],
    ['a count missing', { rides: [{ province: 'CU-04', requested: 1, completed: 0 }], drivers: [] }], ['a ride without a province', { rides: [{ ...ride('x', 1), province: null }], drivers: [] }],
    ['a driver count missing', { rides: [], drivers: [{ province: 'matanzas' }] }],
  ])('an answer it does not understand is an error and never a zero: %s', (_what, raw) => {
    expect(() => parseProvinceReport(raw)).toThrow('Province report unavailable');
  });
});

describe('reading it', () => {
  it('asks for the same days as the charts', async () => {
    rpc.mockResolvedValue({ data: { rides: [], drivers: [] }, error: null });
    await panelMetricsService.getProvinceReport(panelMetricPeriod(7, Date.parse('2026-12-15T15:00:00Z')));
    expect(rpc.mock.calls).toEqual([['admin_rides_by_province', { p_from: '2026-12-09T04:00:00.000Z', p_to: '2026-12-16T04:00:00.000Z' }]]);
  });

  it('says when the base does not have it yet, and passes any other error on', async () => {
    const period = panelMetricPeriod(7);
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    await expect(panelMetricsService.getProvinceReport(period)).rejects.toMatchObject({ code: PROVINCE_REPORT_UNAVAILABLE });
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'no' } });
    await expect(panelMetricsService.getProvinceReport(period)).rejects.toMatchObject({ code: '42501' });
  });
});
