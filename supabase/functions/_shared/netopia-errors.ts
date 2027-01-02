// ============================================================
// TriciGo — NETOPIA error translation (Edge Function mirror)
//
// The other half of `packages/utils/src/netopia-errors.ts`, which Deno
// cannot import. Both recognize the same messages of NETOPIA, and a
// test compares them: a new one goes in BOTH. That one gives the key of
// the text in the person's language; this one, the Spanish of the push.
//
// Used by: process-netopia-webhook/index.ts → sendPaymentNotification
//
// Origin: bug investigation of intent d3fc744f (2026-05-23). Plan:
// ~/.claude/plans/rol-eres-un-auditor-immutable-platypus.md
// ============================================================

const NETOPIA_ERROR_MAP: Record<string, string> = {
  'Invalid CVV':
    'El código de seguridad (CVV) no fue validado por tu banco. Tu tarjeta NO fue cobrada — verifica el CVV y reintenta.',
  'Insufficient funds':
    'Saldo insuficiente en tu tarjeta. Tu tarjeta NO fue cobrada.',
  'Card declined':
    'Tu banco rechazó la transacción. Tu tarjeta NO fue cobrada — contacta a tu banco si el rechazo es inesperado.',
  'Expired card':
    'Tu tarjeta está vencida. Tu tarjeta NO fue cobrada.',
  '3DS authentication failed':
    'La verificación 3D-Secure (OTP) falló. Tu tarjeta NO fue cobrada — reintenta con el código correcto.',
  // Seen in prod (provider_error_code 17).
  'Invalid card number':
    'El número de tarjeta no es válido. Tu tarjeta NO fue cobrada — verifica los datos y reintenta.',
  'Do not honor':
    'Tu banco no autorizó la transacción. Tu tarjeta NO fue cobrada — contacta a tu banco o prueba otra tarjeta.',
  'Transaction declined':
    'Tu banco rechazó la transacción. Tu tarjeta NO fue cobrada — prueba otra tarjeta o contacta a tu banco.',
  'Restricted card':
    'Tu tarjeta tiene restricciones para este pago. Tu tarjeta NO fue cobrada — prueba otra tarjeta.',
  'Exceeds withdrawal limit':
    'Superaste el límite de tu tarjeta. Tu tarjeta NO fue cobrada — prueba un monto menor u otra tarjeta.',
  'Limit exceeded':
    'Superaste el límite de tu tarjeta. Tu tarjeta NO fue cobrada — prueba un monto menor u otra tarjeta.',
  'Authentication timeout':
    'La verificación 3D-Secure expiró. Tu tarjeta NO fue cobrada — reintenta y confirma el código a tiempo.',
  'Incorrect cardholder name':
    'El nombre del titular no coincide con la tarjeta. Tu tarjeta NO fue cobrada — verifica los datos.',
};

export function translateNetopiaError(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) {
    return 'El procesador rechazó el pago. Tu tarjeta NO fue cobrada — reintenta o usa otra tarjeta.';
  }
  return NETOPIA_ERROR_MAP[raw] ?? `${raw}. Tu tarjeta NO fue cobrada.`;
}
