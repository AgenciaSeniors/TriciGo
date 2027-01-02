/**
 * Human label for a `user_known_devices.platform` value. The column stores
 * the raw `Platform.OS` ("ios", "android", "web"); showing it as-is put
 * lowercase English words in the device list (TG-74).
 */
const PLATFORM_LABELS: Record<string, string> = {
  ios: 'iOS',
  android: 'Android',
  web: 'Web',
};

export function devicePlatformLabel(platform: string | null | undefined): string | null {
  if (!platform) return null;
  return PLATFORM_LABELS[platform.toLowerCase()] ?? platform;
}
