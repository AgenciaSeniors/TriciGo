// ============================================================
// TriciGo — User & Customer Types
// ============================================================

import type { Language, PaymentMethod, UserLevel, UserRole } from './enums';
import type { RidePreferences } from './ride';

/** Contact fields selected by panel lists. The parent row supplies the record id. */
export interface PanelPerson {
  full_name?: string | null;
  phone?: string | null;
  email?: string | null;
  role?: UserRole;
}

export interface User {
  id: string;
  /**
   * E.164 (+53XXXXXXXX) o `null` cuando la cuenta todavía no vinculó teléfono
   * — el caso de las altas por Google/Apple/email, que llegan sin número y
   * quedan retenidas en /verify-phone por el gate de perfil incompleto.
   * Hasta la migración 00530 esto se representaba con la cadena vacía, que
   * pasaba los chequeos IS NOT NULL y solo funcionaba por ser falsy en JS.
   */
  phone: string | null;
  email: string | null;
  full_name: string;
  role: UserRole;
  avatar_url: string | null;
  preferred_language: Language;
  level: UserLevel;
  total_rides: number;
  total_spent: number;
  cancellation_count: number;
  last_cancellation_at: string | null;
  is_active: boolean;
  sms_notifications_enabled: boolean;
  /**
   * 00618: consent to marketing. `null` = never asked (users who registered
   * before the question existed). Up to 1.8.1 the question named WhatsApp, SMS
   * and email; since TG-93 only email, the one channel that reads it, so a yes
   * given after that does not cover WhatsApp or SMS. Optional because a cached
   * user, or a database without 00618, has no such field.
   */
  marketing_opt_in?: boolean | null;
  /** Server time of the current choice; the database stamps it. */
  marketing_opt_in_at?: string | null;
  marketing_opt_in_source?: MarketingOptInSource | null;
  created_at: string;
  updated_at: string;
}

/** Where the marketing consent was given or withdrawn. */
export type MarketingOptInSource = 'signup' | 'prompt' | 'settings' | 'email_link';

export interface SavedLocation {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  /** Fixed slot. Legacy rows have no kind and fall back to the label
   *  ("Casa" / "Trabajo") — see resolveFixedPlaces in @tricigo/utils. */
  kind?: 'home' | 'work' | 'other';
  /** Details for the driver saved with the place ("#302 apto 4, edificio
   *  azul"); prefilled into the ride's notes when the place is chosen. */
  details?: string | null;
}

export interface CustomerProfile {
  id: string;
  user_id: string;
  default_payment_method: PaymentMethod;
  saved_locations: SavedLocation[];
  /** Average rating from drivers (1-5), default 5.00 */
  rating_avg: number;
  /** Rider default trip preferences */
  ride_preferences?: RidePreferences;
  created_at: string;
  updated_at: string;
}

export interface TrustedContact {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  email?: string | null;
  relationship: string;
  auto_share: boolean;
  is_emergency: boolean;
  created_at: string;
  updated_at: string;
}

export interface UserDevice {
  id: string;
  user_id: string;
  push_token: string | null;
  platform: 'ios' | 'android' | 'web';
  created_at: string;
}

/** What get_my_email_status (00643) says about the caller's users.email. */
export type EmailConfirmationState = 'none' | 'unconfirmed' | 'proven';

export interface EmailConfirmationStatus {
  /** users.email trimmed, or null when empty or the phone-OTP placeholder. */
  email: string | null;
  status: EmailConfirmationState;
  /** When the newest still-valid confirmation link was sent, or null. */
  linkSentAt: string | null;
}
