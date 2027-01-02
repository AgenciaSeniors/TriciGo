import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { requiredDocumentTypes, verifiedRequiredDocuments } from './vehicle-requirements';

const codeOf = (path: string) => {
  // A Windows checkout may have CRLF in one of the two files.
  const text = readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r/g, '');
  const start = text.indexOf('const MOTOR_VEHICLE_DOCUMENTS');
  expect(start).toBeGreaterThan(0);
  return text.slice(start);
};

describe('vehicle-requirements (the copy auto-admin uses)', () => {
  it('is the same code as @tricigo/utils', () => {
    expect(codeOf('./vehicle-requirements.ts')).toBe(codeOf('../../../packages/utils/src/vehicleRequirements.ts'));
  });

  it('does not approve a bicycle with the verified photo of the old moto while the new one is pending', () => {
    const bicycle = { type: 'bicicleta', photo_required_since: '2026-12-01T00:00:00Z' };
    const documents = [
      { document_type: 'national_id', is_verified: true, uploaded_at: '2026-01-01T00:00:00Z' },
      { document_type: 'selfie', is_verified: true, uploaded_at: '2026-01-01T00:00:00Z' },
      { document_type: 'vehicle_photo', is_verified: true, uploaded_at: '2026-01-01T00:00:00Z' },
      { document_type: 'vehicle_photo', is_verified: false, uploaded_at: '2026-12-02T00:00:00Z' },
    ];
    expect(verifiedRequiredDocuments(bicycle, documents).length).toBeLessThan(requiredDocumentTypes('bicicleta').length);
  });
});
