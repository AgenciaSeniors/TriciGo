import { AlertTriangle, Building2, CarFront, Headphones, MapPin, PackageX, Scale, UserCheck, type LucideIcon } from 'lucide-react';
import type { DashboardMetrics } from '@tricigo/api/services/admin';
import { canOpenPanelPath, type PanelRole } from '@tricigo/utils/adminPanelAccess';

export interface WaitingQueue {
  id: 'incidents' | 'parcels' | 'disputes' | 'drivers' | 'vehicles' | 'tickets' | 'businesses' | 'places';
  /** null: not known (the read failed, or 00737, or 00745 for the vehicles, is not applied yet). */
  count: number | null;
  /** The list that explains the number, with the same filter. */
  href: string;
  icon: LucideIcon;
  tone: 'danger' | 'warning';
  labelKey: string;
  bodyKey: string;
}

/**
 * What waits for someone of the team, for the bell and the home. Only the queues whose page the
 * role can open: the operator does not open the places.
 */
export function waitingQueues(metrics: DashboardMetrics | null, role: PanelRole | null): WaitingQueue[] {
  const queues: WaitingQueue[] = [
    {
      id: 'incidents', count: metrics?.open_incidents ?? null, href: '/incidents?status=open', icon: AlertTriangle, tone: 'danger',
      labelKey: 'notifications_bell.incidents', bodyKey: 'notifications_bell.incidents_body',
    },
    {
      // 00873: a driver has each of them in the vehicle until somebody decides.
      id: 'parcels', count: metrics?.parcels_to_decide ?? null, href: '/undelivered-parcels', icon: PackageX, tone: 'danger',
      labelKey: 'notifications_bell.parcels', bodyKey: 'notifications_bell.parcels_body',
    },
    {
      id: 'disputes', count: metrics?.open_disputes ?? null, href: '/disputes?status=open', icon: Scale, tone: 'warning',
      labelKey: 'notifications_bell.disputes', bodyKey: 'notifications_bell.disputes_body',
    },
    {
      id: 'drivers', count: metrics?.drivers_to_review ?? null, href: '/drivers?status=under_review', icon: UserCheck, tone: 'warning',
      labelKey: 'notifications_bell.pending_drivers', bodyKey: 'notifications_bell.pending_drivers_body',
    },
    {
      // 00745: vehicles in review, and approved ones whose plate waits for a confirmation.
      id: 'vehicles', count: metrics?.vehicles_to_review ?? null, href: '/vehicle-review', icon: CarFront, tone: 'warning',
      labelKey: 'notifications_bell.vehicles', bodyKey: 'notifications_bell.vehicles_body',
    },
    {
      id: 'tickets', count: metrics?.open_tickets ?? null, href: '/support', icon: Headphones, tone: 'warning',
      labelKey: 'notifications_bell.tickets', bodyKey: 'notifications_bell.tickets_body',
    },
    {
      id: 'businesses', count: metrics?.pending_businesses ?? null, href: '/businesses?status=pending', icon: Building2, tone: 'warning',
      labelKey: 'notifications_bell.businesses', bodyKey: 'notifications_bell.businesses_body',
    },
    {
      id: 'places', count: metrics?.pending_poi_submissions ?? null, href: '/pois/submissions', icon: MapPin, tone: 'warning',
      labelKey: 'notifications_bell.places', bodyKey: 'notifications_bell.places_body',
    },
  ];
  return queues.filter((q) => role !== null && canOpenPanelPath(role, q.href.split('?')[0]!));
}
