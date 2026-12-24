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
  { text: 'SOS activado por conductor durante viaje', reason: 'the SOS description sent to the server; the team reads it in Spanish (profile/safety and the trip screen)' },
  { text: 'TriciGo', file: 'app/(auth)/login.tsx', reason: 'the brand name, the label of the logo' },
  { text: 'Vehículos de prueba', file: 'app/(tabs)/index.tsx', reason: 'the vehicle preview switch only dev and demo builds show, never a store build' },
  { text: 'Reportado por el conductor desde el chat del viaje.', file: 'app/chat/[rideId].tsx', reason: 'the description of the report sent to the server; the team reads it in Spanish' },
  { text: 'Juan Pérez', file: 'app/onboarding/personal-info.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: 'OK', file: 'app/profile/edit-vehicle.tsx', reason: 'the alert\'s button, the same word in every language' },
  { text: 'Reseña reportada como abusiva', file: 'app/profile/reviews.tsx', reason: 'the report reason sent to the server; the team reads it in Spanish' },
  { text: 'Español', file: 'app/profile/settings.tsx', reason: 'a language\'s name in its own language' },
  { text: 'km', file: 'app/trip/[id].tsx', reason: 'a unit, the same in every language' },
  { text: '+53XXXXXXXX', file: 'app/wallet/gift.tsx', reason: 'the format of a Cuban phone number, the same in every language' },
  { text: '+${} TriciCoin', file: 'app/wallet/recharge.tsx', reason: 'an amount and the currency\'s name, the same in every language' },
  { text: '${}-${} USD', file: 'app/wallet/recharge.tsx', reason: 'an amount range and a currency code, the same in every language' },
  { text: '${} → +${} TriciCoin', file: 'app/wallet/recharge.tsx', reason: 'a formatted dollar amount and the currency\'s name, the same in every language' },
  { text: 'Juan Pérez', file: 'src/components/AddContactSheet.tsx', reason: 'a person\'s name used as a placeholder' },
  { text: 'CUP', file: 'src/components/EarningsBarChart.tsx', reason: 'the currency code that labels the chart axis, the same in every language' },
  { text: '(CUP)', file: 'src/components/earnings/EarningsGoalCard.tsx', reason: 'a currency code, the same in every language' },
  { text: 'sin detalle', file: 'src/components/ExcessDistanceSheet.tsx', reason: 'goes into the excess-distance reason sent to the server; the team reads it in Spanish' },
  { text: 'SOS', file: 'src/components/trip/TripActionToolbar.tsx', reason: 'the emergency signal, the same in every language' },
  { text: 'TriciGo', file: 'src/stores/ride.store.ts', reason: 'the brand as the title of a notification or of the share sheet, the same in every language' },
  { text: 'Código de referido inválido', file: 'src/utils/inviteCode.ts', reason: 'compared with the error message the referral service throws; never shown' },
  { text: 'PDF: ${}', file: 'app/profile/documents.tsx', reason: 'a file type and the file\'s name, the same in es, en and pt' },
  { text: 'Ticket', file: 'app/profile/ticket-detail.tsx', reason: 'title while the ticket\'s subject loads: the same word in es, en and pt' },
  { text: '¡Qué bolá, asere! Pancho por aquí, de La Habana Vieja.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: 'A ver, ¿qué se te enredó? Que eso lo cuadramos tú y yo.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: '¡Oye, dime! Soy Yani, de Santa Clara.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: '¿Qué te salió en la pantalla? A ver, léeme eso un momentico.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: '¡Buenas! ¿Cómo va la cosa? Soy Rafa, de Camagüey.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: 'Oye, ponme un ejemplo y lo vemos juntos.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: '¿Cómo tú estás, mi vida? Soy Mariela, de Santiago de Cuba.', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
  { text: 'Ven acá, cuéntame. ¿Qué te hace falta?', file: 'src/components/assistant/voices.ts', reason: 'what the recording says, shown while it sounds; it is only offered with the app in Spanish' },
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
