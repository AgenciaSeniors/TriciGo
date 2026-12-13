// Guardrail: no Spanish a person reads is written outside t() in the passenger
// app (follow-up of TG-92). With the app in English or Portuguese, text written
// straight into a screen still showed in Spanish. The scanner and what it
// reports are described in packages/screen-test/src/untranslatedText.ts.
//
// @tricigo/ui is shown by both apps; it is checked here, not in the driver's test.

import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  checkUntranslated,
  scanUntranslatedApp,
  type Allowed,
  type IgnoredFile,
} from '@tricigo/screen-test/untranslated-text';

/** Spanish that stays Spanish in every language, each with its reason. */
const ALLOWED: Allowed[] = [
  { text: '${}: ${} Stack: ${}', file: 'app/_layout.tsx', reason: 'crash alert gated to __DEV__: only developers see it' },
  { text: 'App Error', file: 'app/_layout.tsx', reason: 'crash alert gated to __DEV__: only developers see it' },
  { text: 'ERROR', file: 'app/_layout.tsx', reason: 'crash alert gated to __DEV__: only developers see it' },
  { text: 'FATAL ERROR', file: 'app/_layout.tsx', reason: 'crash alert gated to __DEV__: only developers see it' },
  { text: 'OK', file: 'app/_layout.tsx', reason: 'crash alert gated to __DEV__: only developers see it' },
  { text: 'Código de referido inválido', file: 'app/(auth)/complete-profile.tsx', reason: 'compared with the message referralService.applyInviteCode throws; never shown' },
  { text: '(x', file: 'app/(tabs)/index.tsx', reason: 'multiplier notation (x1.5) after a translated label' },
  { text: '/km', file: 'app/(tabs)/index.tsx', reason: 'unit (per kilometre)' },
  { text: '${} (cm)', file: 'app/(tabs)/index.tsx', reason: 'a translated label (length, width, height) followed by the unit cm' },
  { text: '1 USD =', file: 'app/(tabs)/index.tsx', reason: 'exchange rate written with currency codes' },
  { text: '5XXXXXXX', file: 'app/(tabs)/index.tsx', reason: 'phone number format after the +53 prefix, the same in every language' },
  { text: 'Cerca de ${}', file: 'app/(tabs)/index.tsx', reason: 'the server reads it: _ride_address_is_placeholder (00546) replaces it with the real corner' },
  { text: 'CUP', file: 'app/(tabs)/index.tsx', reason: 'currency code' },
  { text: 'Go', file: 'app/(tabs)/index.tsx', reason: 'the TriciGo wordmark, drawn in two colours' },
  { text: 'km', file: 'app/(tabs)/index.tsx', reason: 'unit (kilometres), the same in es, en and pt' },
  { text: 'km · ~', file: 'app/(tabs)/index.tsx', reason: 'unit (kilometres) and separators' },
  { text: 'Mi ubicación', file: 'app/(tabs)/index.tsx', reason: 'the server reads it: a placeholder address that _ride_address_is_placeholder (00546) replaces with the real corner' },
  { text: 'min', file: 'app/(tabs)/index.tsx', reason: 'unit (minutes), the same in es, en and pt' },
  { text: 'Trici', file: 'app/(tabs)/index.tsx', reason: 'the TriciGo wordmark, drawn in two colours' },
  { text: 'TriciCoin', file: 'app/(tabs)/index.tsx', reason: 'name of the currency, the same in every language' },
  { text: 'USD', file: 'app/(tabs)/index.tsx', reason: 'currency code' },
  { text: 'Vehículos de prueba', file: 'app/(tabs)/index.tsx', reason: 'test-vehicle preview switch, only in development builds' },
  { text: 'km ·', file: 'app/(tabs)/rides.tsx', reason: 'unit (kilometres) and a separator' },
  { text: '+${} TriciCoin', file: 'app/(tabs)/wallet.tsx', reason: 'an amount and the name of the currency, the same in every language' },
  { text: 'TriciGo logo', file: 'app/profile/about.tsx', reason: 'the brand name with \'logo\', the same in es, en and pt' },
  { text: 'PDF', file: 'app/profile/corporate.tsx', reason: 'file format name' },
  { text: 'Período: ${}', file: 'app/profile/corporate.tsx', reason: 'line of the corporate invoice PDF, a Spanish document for a Cuban company (all its text and its es-CU dates are Spanish)' },
  { text: 'Juan Pérez', file: 'app/profile/emergency-contact.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: 'Español', file: 'app/profile/settings.tsx', reason: 'a language in its own language' },
  { text: 'Ticket', file: 'app/profile/ticket-detail.tsx', reason: 'the same word in es, en and pt (the app\'s own keys say ticket in all three)' },
  { text: 'ID:', file: 'app/ride/[id].tsx', reason: 'abbreviation, the same in es, en and pt' },
  { text: 'km', file: 'app/ride/[id].tsx', reason: 'unit (kilometres)' },
  { text: 'min', file: 'app/ride/[id].tsx', reason: 'unit (minutes)' },
  { text: 'TriciGo v1.0.0', file: 'app/support.tsx', reason: 'brand name and version' },
  { text: '+53XXXXXXXX', file: 'app/wallet/gift.tsx', reason: 'phone number format, the same in every language' },
  { text: 'TriciCoin', file: 'packages/ui/src/BalanceBadge.tsx', reason: 'the currency\'s name, the same in every language' },
  { text: 'TriciCoin', file: 'packages/ui/src/BalanceHeroCard.tsx', reason: 'the currency\'s name, the same in every language' },
  { text: 'USD', file: 'packages/ui/src/BalanceHeroCard.tsx', reason: 'a currency code, the same in every language' },
  { text: 'min)', file: 'packages/ui/src/FareBreakdownCard.tsx', reason: 'a unit, the same in every language' },
  { text: 'x', file: 'packages/ui/src/FareBreakdownCard.tsx', reason: 'the multiplier sign of the surcharge, the same in every language' },
  { text: 'Juan Pérez', file: 'src/components/AddContactSheet.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: 'Al lado de', file: 'src/components/AddressDetailsSheet.tsx', reason: 'quick word appended to the address note the Cuban driver reads' },
  { text: 'Portón', file: 'src/components/AddressDetailsSheet.tsx', reason: 'quick word appended to the address note the Cuban driver reads' },
  { text: 'cafetería', file: 'src/components/AddressSearchInput.tsx', reason: 'search keyword that matches Spanish place names' },
  { text: 'Cerca de ${}', file: 'src/components/AddressSearchInput.tsx', reason: 'the server reads it: _ride_address_is_placeholder (00546) replaces it with the real corner' },
  { text: 'terminal de ómnibus', file: 'src/components/AddressSearchInput.tsx', reason: 'search keyword that matches Spanish place names' },
  { text: 'Cerca de ${}', file: 'src/components/ConfirmLocationScreen.tsx', reason: 'the server reads it: _ride_address_is_placeholder (00546) replaces it with the real corner' },
  { text: 'MODO DEMO · ${} · NO PRODUCCIÓN', file: 'src/components/DemoBanner.tsx', reason: 'demo-mode banner, only in demo builds' },
  { text: 'KM', file: 'src/components/PartnerPlacesCarousel.tsx', reason: 'unit (kilometres)' },
  { text: 'km', file: 'src/components/RideActiveView.tsx', reason: 'unit (kilometres)' },
  { text: 'SOS', file: 'src/components/RideActiveView.tsx', reason: 'the international distress signal, the same in every language' },
  { text: 'SOS activado por pasajero durante viaje', file: 'src/components/RideActiveView.tsx', reason: 'SOS description sent to the server; the team reads it' },
  { text: 'km', file: 'src/components/RideCompleteView.tsx', reason: 'unit (kilometres)' },
  { text: 'min', file: 'src/components/RideCompleteView.tsx', reason: 'unit (minutes)' },
  { text: 'SOS activado por pasajero durante viaje', file: 'src/components/SafetySheet.tsx', reason: 'SOS description sent to the server; the team reads it' },
  { text: 'TriciGo', file: 'src/components/WebActiveRideView.tsx', reason: 'the brand as the title of a notification or of the share sheet, the same in every language' },
  { text: 'e/', file: 'src/components/WebAddressInput.tsx', reason: 'Cuban address form \'X e/ Y y Z\': the row shows the exact address that is searched and saved, which the driver reads' },
  { text: 'Local', file: 'src/components/WebAddressInput.tsx', reason: 'source tag of a result from our own places, the same word in es, en and pt' },
  { text: 'y', file: 'src/components/WebAddressInput.tsx', reason: 'Cuban address form \'X e/ Y y Z\': the row shows the exact address that is searched and saved, which the driver reads' },
  { text: 'Brasília', file: 'src/config/demo.ts', reason: 'place name, demo mode only' },
  { text: 'La Habana', file: 'src/config/demo.ts', reason: 'place name, demo mode only' },
  { text: 'Rio de Janeiro', file: 'src/config/demo.ts', reason: 'place name, demo mode only' },
  { text: 'En revisión', file: 'src/utils/corporateStatus.ts', reason: 'Spanish default kept next to its labelKey (corporate.status_pending); corporate.tsx calls t(labelKey, { defaultValue: label }) and corporateStatus.test.ts pins the property name' },
  { text: '${} m', file: 'src/components/AddressSearchInput.tsx', reason: 'a distance and its unit (metres), the same in es, en and pt' },
  { text: '${} km', file: 'src/components/AddressSearchInput.tsx', reason: 'a distance and its unit (kilometres), the same in es, en and pt' },
  { text: 'TriciCoin', file: 'src/components/CreateRecurringRideSheet.tsx', reason: 'name of the currency, the same in every language' },
  { text: 'TriciCoin', file: 'src/components/EditRecurringRideSheet.tsx', reason: 'name of the currency, the same in every language' },
  { text: '< 1 min', file: 'src/components/ProximityBanner.tsx', reason: 'a time and its unit (minutes), the same in es, en and pt' },
  { text: '~${} min', file: 'src/components/ProximityBanner.tsx', reason: 'a time and its unit (minutes), the same in es, en and pt' },
  { text: '< 1 min', file: 'src/components/WebActiveRideView.tsx', reason: 'a time and its unit (minutes), the same in es, en and pt' },
  { text: '~${} min', file: 'src/components/WebActiveRideView.tsx', reason: 'a time and its unit (minutes), the same in es, en and pt' },
  { text: 'Weather fare', file: 'packages/ui/src/FareBreakdownCard.tsx', reason: 'fallback of a label prop: the only caller (the booking review) passes it translated' },
  { text: 'Dynamic pricing', file: 'packages/ui/src/FareBreakdownCard.tsx', reason: 'fallback of a label prop: the only caller (the booking review) passes it translated' },
  { text: 'Wait time', file: 'packages/ui/src/FareBreakdownCard.tsx', reason: 'fallback of a label prop: the only caller passes no wait charge, so the line is never drawn' },
  { text: 'Rango estimado', file: 'packages/ui/src/FareBreakdownCard.tsx', reason: 'fallback of a label prop: the only caller (the booking review) passes it translated' },
];

/** Files nothing in is checked, each with its reason. */
const IGNORED_FILES: IgnoredFile[] = [
  { file: 'app/dev/proxy-test.tsx', reason: 'developer-only NETOPIA proxy test screen' },
];

const findings = [
  ...scanUntranslatedApp(join(__dirname, '..', '..'), ['app', 'src']),
  ...scanUntranslatedApp(join(__dirname, '..', '..', '..', '..'), ['packages/ui/src']),
];

describe('passenger app text written outside t()', () => {
  it('reads the sources', () => {
    // A scanner that stopped finding text would pass the check below. This one
    // stays Spanish on purpose: the server reads it (00546).
    expect(findings).toContainEqual(
      expect.objectContaining({ file: 'src/components/AddressSearchInput.tsx', text: 'Cerca de ${}' }),
    );
  });

  it('has no Spanish outside t(), apart from the texts listed with their reason', () => {
    expect(checkUntranslated(findings, ALLOWED, IGNORED_FILES)).toEqual([]);
  });
});
