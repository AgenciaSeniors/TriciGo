# Inviting a friend

Both apps expose referrals in the profile. The web profile has a separate
menu label. The screens read the user's code, referral history and
`hasBeenReferred`. A previous referral hides the manual entry form.
Sharing a code opens the system share sheet on mobile.

## Two entry paths

The profile submits a friend's code through `applyReferralCode` and
`apply_referral_code`. A `/refer/[code]` link can also represent an
acquisition campaign. The mobile link handler saves the code for sign-in
or calls `applyInviteCode` immediately for an authenticated user. That
service tries the signup path (00619) before a friend's code. Check which
path succeeded before expecting a referral history entry.

## When a reward can appear

A pending referral needs a qualifying first completed ride. For a referred
driver, 00615 moved the trigger from approval to the first ride as driver
with a customer other than the referrer or driver. Migration 00658 checks
the confirmed phone and prevents another reward for the same referred
phone. Applying one's own code is also rejected.

The screens read `referral_bonus_cup`, `referral_bonus_driver_cup` and
`referral_welcome_bonus_cup`. The driver reward trigger also checks
`referral_welcome_bonus_driver_cup` before falling back to the general
welcome amount (00483, 00615, 00666). Amounts depend on role and
configuration. UI defaults cannot establish the current payout. These
settings are separate from a feature switch.

For a local check, mock pending, rewarded and invalidated rows, an
unconfirmed phone, an already referred account and an acquisition link.
Compare the driver and passenger histories with the wallet entries.
