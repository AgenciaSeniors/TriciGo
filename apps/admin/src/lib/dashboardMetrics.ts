'use client';

import { serverNowMs } from '@tricigo/api/serverClock';
import { havanaMidnightUtc } from '@tricigo/utils';
import { adminService } from '@tricigo/api/services/admin';
import { createSharedRequests } from '@tricigo/utils/sharedRequest';

const shared = createSharedRequests();

/**
 * The dashboard metrics (get_admin_dashboard_metrics), shared by the header bell
 * and the dashboard: callers within maxAgeMs share one request for the same Havana date.
 */
export function getDashboardMetricsShared(maxAgeMs = 20_000) {
  const day = havanaMidnightUtc(new Date(serverNowMs())).toISOString();
  return shared(`dashboard-metrics:${day}`, maxAgeMs, () => adminService.getDashboardMetrics());
}
