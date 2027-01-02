/** Keep the Back event that hides the keyboard from also closing its sheet. */
export function shouldSheetCloseOnBack({
  keyboardVisible,
  keyboardHiddenAt,
  now,
}: {
  keyboardVisible: boolean;
  keyboardHiddenAt: number | null;
  now: number;
}): boolean {
  if (keyboardVisible) return false;
  return keyboardHiddenAt === null || now - keyboardHiddenAt >= 500;
}
