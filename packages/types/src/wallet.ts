// ============================================================
// TriciGo — Wallet & Ledger Types
// Double-entry ledger model: every financial operation creates
// immutable entries (debit + credit pairs). Balance is derived,
// never directly mutated.
//
// Currency: 1 TRC = 1 CUP (whole units, no centavos).
// USD conversion via eltoque exchange rate.
// ============================================================

import type { PanelPerson } from './user';
import type {
  LedgerEntryType,
  LedgerTransactionStatus,
  WalletAccountType,
} from './enums';

export interface WalletAccount {
  id: string;
  user_id: string;
  account_type: WalletAccountType;
  /** Current available balance in TRC whole units (1 TRC = 1 CUP) */
  balance: number;
  /** Amount currently held/locked (e.g., during active ride) */
  held_balance: number;
  currency: 'TRC';
  is_active: boolean;
  is_frozen: boolean;
  frozen_reason: string | null;
  frozen_at: string | null;
  frozen_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface LedgerTransaction {
  id: string;
  /** Caller-supplied key to prevent duplicate operations */
  idempotency_key: string;
  type: LedgerEntryType;
  status: LedgerTransactionStatus;
  /** What business entity this relates to (e.g., 'ride', 'transfer') */
  reference_type: string | null;
  /** ID of the referenced entity */
  reference_id: string | null;
  description: string;
  metadata: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  /**
   * Gross transaction magnitude (max abs of its ledger_entries). Not a real
   * column — populated by adminService.getAdminTransactions for the admin
   * ledger view/CSV so the "Monto" is visible (PASS #3 ADMIN-LEDGER-AMOUNT).
   */
  amount?: number;
  /** Distinct wallet owners involved in the transaction shown in the panel. */
  participants?: { user_id: string; owner?: PanelPerson | null }[];
}

export interface LedgerEntry {
  id: string;
  transaction_id: string;
  account_id: string;
  /** Positive = credit, Negative = debit. In TRC whole units. */
  amount: number;
  /** Account balance after this entry was applied */
  balance_after: number;
  created_at: string;
}

export interface WalletTransfer {
  id: string;
  /** Null for platform/admin-originated gifts (00345 admin_send_gift). */
  from_user_id: string | null;
  to_user_id: string;
  /** Amount in TRC whole units */
  amount: number;
  transaction_id: string;
  note: string | null;
  /** 'gift' | 'gift_reversal' | 'transfer' (legacy pre-00274). Added 00343. */
  kind: string;
  /** Set when an admin reversed this gift (00345). */
  reversed_at: string | null;
  reversed_by: string | null;
  /** When this row IS a reversal, points to the original transfer. */
  reversal_of: string | null;
  created_at: string;
  /** Embedded sender, only populated by the admin listGifts FK embed. Null for platform-originated gifts. */
  from_user?: { id: string; full_name: string | null; phone: string | null } | null;
  /** Embedded recipient, only populated by the admin listGifts FK embed. */
  to_user?: { id: string; full_name: string | null; phone: string | null } | null;
}

export interface WalletRechargeRequest {
  id: string;
  user_id: string;
  amount: number;
  status: 'pending' | 'approved' | 'rejected';
  processed_by: string | null;
  processed_at: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export type FraudAlertType =
  | 'unusual_transfer'
  | 'rapid_recharges'
  | 'suspicious_cancellations'
  | 'velocity_anomaly';

export type FraudSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface FraudAlert {
  id: string;
  user_id: string;
  user?: PanelPerson | null;
  alert_type: FraudAlertType;
  severity: FraudSeverity;
  details: Record<string, unknown> | null;
  resolved: boolean;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
}

/** Summary view for displaying wallet info in the UI */
export interface WalletSummary {
  available_balance: number;
  held_balance: number;
  total_earned: number;
  total_spent: number;
  currency: 'TRC';
  /**
   * wallet_accounts.id of the summarized account. Lets callers paginate
   * `ledger_transactions` by account_id without a second lookup. Null
   * when the account doesn't exist yet.
   */
  account_id: string | null;
}

/**
 * Which wallet_accounts.account_type the caller wants summarized.
 * Matches a subset of the public.wallet_account_type enum.
 *
 * 00300: added 'tricicoin' — single-wallet driver model. The driver's
 * recargas NETOPIA y comisiones por viaje viven aquí. Legacy 'driver_cash'
 * sigue listado para callers que necesitan inspeccionar la deuda histórica
 * pre-#146 (no se usa para flows nuevos).
 */
export type WalletAccountKind = 'customer_cash' | 'driver_cash' | 'tricicoin';

/** One row of driver earnings grouped by zone (top 5 from RPC). */
export interface DriverEarningsByZone {
  zone_id: string;
  zone_name: string;
  trip_count: number;
  total_fare_cup: number;
  total_earnings_cup: number;
}

/** Driver quota status for the quota system */
export interface DriverQuotaStatus {
  /** Current quota balance in TRC (= CUP) */
  balance: number;
  /** Total amount ever recharged into quota */
  total_recharged: number;
  /** Whether the low-quota warning is active */
  warning_active: boolean;
  /** Remaining grace trips (when quota = 0) */
  grace_trips_remaining: number;
  /** Whether the driver is blocked from accepting trips */
  blocked: boolean;
  /** The deduction rate (e.g., 0.15 = 15%) */
  deduction_rate: number;
}
