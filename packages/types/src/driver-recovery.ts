// Driver account recovery (00699): what the onboarding learns before any SMS.

/** check_driver_signup_conflicts, for the signed-in caller. */
export interface SignupConflicts {
  /** The typed number already belongs to another active account. */
  phoneTaken: boolean;
  /** The typed carnet is already on another driver profile. */
  identityTaken: boolean;
  /** Last two digits of that profile's confirmed phone, or null. */
  phoneSuffix: string | null;
  /** 'ab…@domain' of that profile's confirmed e-mail, or null. */
  emailMasked: string | null;
  /** True when a recovery code can be mailed to that profile. */
  recoverable: boolean;
}

/** What personal-info does after the check. */
export type SignupConflictAction = 'continue' | 'phone_taken' | 'identity_taken' | 'rate_limited';
