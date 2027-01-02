import { describe, it, expect } from 'vitest';
import { devicePlatformLabel } from '../devicePlatform';

describe('devicePlatformLabel', () => {
  it('names the platforms the apps report', () => {
    expect(devicePlatformLabel('ios')).toBe('iOS');
    expect(devicePlatformLabel('android')).toBe('Android');
    expect(devicePlatformLabel('web')).toBe('Web');
    expect(devicePlatformLabel('IOS')).toBe('iOS');
  });
  it('keeps unknown values and drops empty ones', () => {
    expect(devicePlatformLabel('windows')).toBe('windows');
    expect(devicePlatformLabel(null)).toBeNull();
    expect(devicePlatformLabel('')).toBeNull();
  });
});
