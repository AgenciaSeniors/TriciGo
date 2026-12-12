// Guardrail: no Spanish a person reads is written outside t() in the driver app
// (follow-up of TG-92). With the app in English or Portuguese, text written
// straight into a screen still showed in Spanish. The scanner and what it
// reports are described in packages/screen-test/src/untranslatedText.ts.
//
// @tricigo/ui is checked by the passenger app's test.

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
  { text: 'min', reason: 'a unit, the same in every language (trip detail, trip summary and wait timer)' },
  { text: 'min)', reason: 'a unit, the same in every language (trip detail and wait timer)' },
  { text: 'P123456', reason: 'an example Cuban plate number, the same in every language (onboarding and edit vehicle)' },
  { text: 'SOS activado por conductor durante viaje', reason: 'the SOS description sent to the server; the team reads it in Spanish (profile/safety and the trip screen)' },
  { text: 'Cuba +53', file: 'app/(auth)/login.tsx', reason: 'a country\'s name and its dialing code, the same in every language' },
  { text: 'TriciGo', file: 'app/(auth)/login.tsx', reason: 'the brand name, the label of the logo' },
  { text: 'Vehículos de prueba', file: 'app/(tabs)/index.tsx', reason: 'the vehicle preview switch only dev and demo builds show, never a store build' },
  { text: 'Reportado por el conductor desde el chat del viaje.', file: 'app/chat/[rideId].tsx', reason: 'the description of the report sent to the server; the team reads it in Spanish' },
  { text: 'Juan Pérez', file: 'app/onboarding/personal-info.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: 'Custom', file: 'app/profile/edit-vehicle.tsx', reason: 'an example vehicle make (a name), the same in every language' },
  { text: 'OK', file: 'app/profile/edit-vehicle.tsx', reason: 'the alert\'s button, the same word in every language' },
  { text: '/km', file: 'app/profile/pricing.tsx', reason: 'a unit, the same in every language' },
  { text: '/km (', file: 'app/profile/pricing.tsx', reason: 'a unit, the same in every language' },
  { text: '/km (~$', file: 'app/profile/pricing.tsx', reason: 'a unit, the same in every language' },
  { text: '1 USD =', file: 'app/profile/pricing.tsx', reason: 'the exchange rate: currency codes and a number, the same in every language' },
  { text: 'CUP', file: 'app/profile/pricing.tsx', reason: 'a currency code, the same in every language' },
  { text: 'CUP/km', file: 'app/profile/pricing.tsx', reason: 'a currency code and a unit, the same in every language' },
  { text: 'USD/km)', file: 'app/profile/pricing.tsx', reason: 'a currency code and a unit, the same in every language' },
  { text: 'x)', file: 'app/profile/pricing.tsx', reason: 'the multiplier sign, the same in every language' },
  { text: 'Reseña reportada como abusiva', file: 'app/profile/reviews.tsx', reason: 'the report reason sent to the server; the team reads it in Spanish' },
  { text: 'Español', file: 'app/profile/settings.tsx', reason: 'a language\'s name in its own language' },
  { text: 'km', file: 'app/trip/[id].tsx', reason: 'a unit, the same in every language' },
  { text: 'km)', file: 'app/trip/[id].tsx', reason: 'a unit, the same in every language' },
  { text: 'x', file: 'app/trip/[id].tsx', reason: 'the multiplier sign of the bad-weather surcharge, the same in every language' },
  { text: '+53XXXXXXXX', file: 'app/wallet/gift.tsx', reason: 'the format of a Cuban phone number, the same in every language' },
  { text: '+${} TriciCoin', file: 'app/wallet/recharge.tsx', reason: 'an amount and the currency\'s name, the same in every language' },
  { text: '${}-${} USD', file: 'app/wallet/recharge.tsx', reason: 'an amount range and a currency code, the same in every language' },
  { text: '$${} USD', file: 'app/wallet/recharge.tsx', reason: 'an amount and a currency code, the same in every language' },
  { text: '$${} USD → +${} TriciCoin', file: 'app/wallet/recharge.tsx', reason: 'amounts, a currency code and the currency\'s name, the same in every language' },
  { text: 'USD', file: 'app/wallet/recharge.tsx', reason: 'a currency code, the same in every language' },
  { text: 'Juan Pérez', file: 'src/components/AddContactSheet.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: '(CUP)', file: 'src/components/earnings/EarningsGoalCard.tsx', reason: 'a currency code, the same in every language' },
  { text: '/h', file: 'src/components/earnings/EarningsStatsCards.tsx', reason: 'a unit (per hour), the same in every language' },
  { text: 'sin detalle', file: 'src/components/ExcessDistanceSheet.tsx', reason: 'goes into the excess-distance reason sent to the server; the team reads it in Spanish' },
  { text: 'LA HABANA', file: 'src/components/RideMapView.tsx', reason: 'a place name, the watermark of the fallback map' },
  { text: 'SOS', file: 'src/components/trip/TripActionToolbar.tsx', reason: 'the emergency signal, the same in every language' },
  { text: 'km ·', file: 'src/components/trip/TripCompleteView.tsx', reason: 'a unit, the same in every language' },
  { text: 'Llegaste a tu destino', file: 'src/hooks/useInAppNavigation.ts', reason: 'spoken by the Spanish (es-ES) voice guidance, whose other spoken instructions come from @tricigo/utils in Spanish' },
  { text: 'TriciGo', file: 'src/stores/ride.store.ts', reason: 'the brand as the title of a notification or of the share sheet, the same in every language' },
  { text: 'Código de referido inválido', file: 'src/utils/inviteCode.ts', reason: 'compared with the error message the referral service throws; never shown' },
  { text: 'C', file: 'app/(tabs)/profile.tsx', reason: 'avatar initial when the driver has no name: a letter, not a word' },
  { text: 'PDF: ${}', file: 'app/profile/documents.tsx', reason: 'a file type and the file\'s name, the same in es, en and pt' },
  { text: 'Ticket', file: 'app/profile/ticket-detail.tsx', reason: 'title while the ticket\'s subject loads: the same word in es, en and pt' },
  { text: '${}s', file: 'src/components/earnings/PerformanceMetricsSection.tsx', reason: 'a time and its unit (seconds), the same in es, en and pt' },
  { text: '12am', file: 'src/components/earnings/PersonalPeakHours.tsx', reason: 'an hour of the day on a chart axis, written the same in every language' },
  { text: '12pm', file: 'src/components/earnings/PersonalPeakHours.tsx', reason: 'an hour of the day on a chart axis, written the same in every language' },
  { text: '${}pm', file: 'src/components/earnings/PersonalPeakHours.tsx', reason: 'an hour of the day on a chart axis, written the same in every language' },
  { text: '${}am', file: 'src/components/earnings/PersonalPeakHours.tsx', reason: 'an hour of the day on a chart axis, written the same in every language' },
];

/** Files nothing in is checked, each with its reason. */
const IGNORED_FILES: IgnoredFile[] = [];

const findings = scanUntranslatedApp(join(__dirname, '..', '..'), ['app', 'src']);

describe('driver app text written outside t()', () => {
  it('reads the sources', () => {
    // A scanner that stopped finding text would pass the check below. This one
    // stays Spanish on purpose: the team reads the SOS report.
    expect(findings).toContainEqual(
      expect.objectContaining({ file: 'src/components/DriverTripView.tsx', text: 'SOS activado por conductor durante viaje' }),
    );
  });

  it('has no Spanish outside t(), apart from the texts listed with their reason', () => {
    expect(checkUntranslated(findings, ALLOWED, IGNORED_FILES)).toEqual([]);
  });
});
