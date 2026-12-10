import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The marketing-consent answer given on this device, per account (TG-74).
 *
 * Complete-profile asks the question (the unchecked box) and saves it to
 * `users.marketing_opt_in`. If that save fails, or the store is later
 * refreshed with a stale profile that still says `null`, the home screen's
 * MarketingConsentSheet used to ask the same question again a few seconds
 * later. This key records that the person already answered, so the sheet
 * stays quiet and only re-sends the saved answer to the server.
 *
 * It is the answer given at sign-up, not the current consent: the server has
 * that one. Send it only with authService.fillMarketingOptIn, which never
 * replaces an answer given later.
 */
const KEY_PREFIX = '@tricigo/marketing_answer:';

export async function rememberMarketingAnswer(userId: string, optIn: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY_PREFIX + userId, optIn ? 'true' : 'false');
  } catch {
    // best-effort
  }
}

/** The answer this account gave on this device, or null if none is stored. */
export async function readMarketingAnswer(userId: string): Promise<boolean | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY_PREFIX + userId);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}
