import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// TG-150: on an iPhone these buttons lost their shape (no size, no border, no background, the content
// in a column). All of them gave Pressable its layout from a style FUNCTION, which iOS dropped; the same
// had happened on Android in some places (CLAUDE.md, "Una función-estilo de Pressable"). react-native-web
// applies it, so a rendered test cannot see the difference: this reads what each button is given.

// A Windows checkout has the files in CRLF; the markers and the end of a tag are written with \n.
const source = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

/** The opening tag, with all its props, of the button that has `marker` in it or inside it. */
function buttonTag(file: string, marker: string): string {
  const code = source(file);
  const at = code.indexOf(marker);
  if (at < 0) throw new Error(`${marker} is not in ${file}`);
  const start = Math.max(code.lastIndexOf('<Pressable', at), code.lastIndexOf('<MapRoundButton', at));
  const end = code.slice(start).search(/\n\s*\/?>\n/);
  return code.slice(start, start + end);
}

it.each([
  ['app/(tabs)/index.tsx', "t('home.simple_map_toggle'"],
  ['app/(tabs)/index.tsx', "t('home.suggest_poi'"],
  ['app/wallet/recharge.tsx', '{presetLabel}\n'],
  ['app/profile/settings.tsx', "name=\"trash-outline\" size={18}"],
  ['src/components/MapRoundButton.tsx', '{children(ink)}'],
  ['src/components/chat/ChatInput.tsx', 'styles.quickReplyText,'],
  ['app/(tabs)/wallet.tsx', "accessibilityLabel={t('wallet.recharge_a11y'"],
  ['app/(tabs)/wallet.tsx', "accessibilityLabel={t('wallet.gift'"],
  // Seen on the iPhone 17 (TG-466): the receipt touched the edge of its card, 29 points tall, and the
  // e-mail and the phones of Help were 19.
  ['app/(tabs)/wallet.tsx', 'openReceiptNative(receipt.pdf_storage_path!'],
  ['app/profile/help.tsx', 'mailto:${SUPPORT_EMAIL}'],
  ['app/profile/help.tsx', 'supportWhatsAppUrl(phone)'],
])('%s: %s has its layout in a plain style object', (file, marker) => {
  expect(buttonTag(file, marker)).not.toMatch(/style=\{\(/);
});
