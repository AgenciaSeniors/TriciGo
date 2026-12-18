import { describe, expect, it } from 'vitest';
import { newestLicenseStands } from '../licenseOnFile';

const lic = (id: string, uploaded_at: string, rejection_reason: string | null = null) =>
  ({ id, document_type: 'drivers_license', uploaded_at, rejection_reason }) as const;

describe('newestLicenseStands (TG-4, Codex review of #1551)', () => {
  it('is false without a license', () => {
    expect(newestLicenseStands([])).toBe(false);
    expect(newestLicenseStands([{ id: 'p', document_type: 'vehicle_photo', uploaded_at: '2026-12-01', rejection_reason: null }])).toBe(false);
  });
  it('takes a license not reviewed yet: the reviewer verifies it', () => {
    expect(newestLicenseStands([lic('a', '2026-12-01T00:00:00Z')])).toBe(true);
  });
  it('an older license does not stand in for the newest, rejected one', () => {
    expect(newestLicenseStands([lic('old', '2026-11-01T00:00:00Z'), lic('new', '2026-12-01T00:00:00Z', 'Ilegible')])).toBe(false);
  });
  it('a newer license after a rejected one stands', () => {
    expect(newestLicenseStands([lic('old', '2026-11-01T00:00:00Z', 'Ilegible'), lic('new', '2026-12-01T00:00:00Z')])).toBe(true);
  });
});
