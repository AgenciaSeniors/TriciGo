import type { IncidentReport, IncidentType } from '@tricigo/types';
import { getSupabaseClient } from '../client';

/** Where the rider reported the driver from. */
export type DriverReportOrigin = 'chat' | 'ride_detail';

/**
 * The description the safety team reads in the admin's incident list. Stored
 * data, in Spanish like the rest of the team's queue; the chat text is the one
 * the app has sent since the report existed.
 */
export const DRIVER_REPORT_DESCRIPTIONS: Record<DriverReportOrigin, string> = {
  chat: 'Reportado por el pasajero desde el chat del viaje.',
  ride_detail: 'Reportado por el pasajero desde el detalle del viaje.',
};

export const incidentService = {
  async createSOSReport(params: {
    ride_id: string;
    reported_by: string;
    against_user_id?: string;
    description: string;
  }): Promise<IncidentReport> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('incident_reports')
      .insert({
        ride_id: params.ride_id,
        reported_by: params.reported_by,
        against_user_id: params.against_user_id ?? null,
        type: 'sos',
        severity: 'critical',
        description: params.description,
        status: 'open',
      })
      .select()
      .single();
    if (error) throw error;
    return data as IncidentReport;
  },

  /**
   * Create a safety report (non-emergency). For post-trip or general safety concerns.
   * With an `id` chosen by the caller, sending it again (its answer was lost) returns
   * the one that was already there, `repeated`.
   */
  async createSafetyReport(params: {
    id?: string;
    ride_id?: string;
    reported_by: string;
    against_user_id?: string;
    type: IncidentType;
    description: string;
  }): Promise<IncidentReport & { repeated?: true }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('incident_reports')
      .insert({
        ...(params.id ? { id: params.id } : null),
        ride_id: params.ride_id ?? null,
        reported_by: params.reported_by,
        against_user_id: params.against_user_id ?? null,
        type: params.type,
        severity: params.type === 'sos' ? 'critical' : 'medium',
        description: params.description,
        status: 'open',
      })
      .select()
      .single();
    if (error?.code === '23505' && params.id) {
      const { data: sent, error: readError } = await supabase.from('incident_reports').select('*').eq('id', params.id).single();
      if (readError) throw readError;
      return { ...(sent as IncidentReport), repeated: true };
    }
    if (error) throw error;
    return data as IncidentReport;
  },

  /**
   * The rider reports the driver of one of their rides (Apple Guideline 1.2).
   * The app's chat and the web's chat and ride detail all report through here,
   * so the safety team gets the same type and description from every surface.
   *
   * The server (00653) accepts it only when the caller is the ride's rider and
   * `driverUserId` (a users.id, not a driver_profiles.id) is its driver.
   */
  async reportRideDriver(params: {
    rideId: string;
    reporterId: string;
    driverUserId: string;
    origin: DriverReportOrigin;
  }): Promise<IncidentReport> {
    return incidentService.createSafetyReport({
      ride_id: params.rideId,
      reported_by: params.reporterId,
      against_user_id: params.driverUserId,
      type: 'driver_behavior',
      description: DRIVER_REPORT_DESCRIPTIONS[params.origin],
    });
  },

  async getIncidentsForRide(rideId: string): Promise<IncidentReport[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('incident_reports')
      .select('*')
      .eq('ride_id', rideId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data as IncidentReport[];
  },

  async getMyIncidents(userId: string): Promise<IncidentReport[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('incident_reports')
      .select('*')
      .eq('reported_by', userId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data as IncidentReport[];
  },
};
