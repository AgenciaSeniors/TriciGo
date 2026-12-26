'use client';

import { customerService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { AccessibilityNeed, RidePreferences } from '@tricigo/types';
import { WebEmptyState } from '@/components/WebEmptyState';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { ChoiceRow, Choices } from '@/components/ui/Choice';
import { Group, List } from '@/components/ui/Group';
import { SaveStatus } from '@/components/ui/SaveStatus';
import { SwitchRow } from '@/components/ui/Switch';
import { readFeatureFlag } from '@/lib/featureFlag';
import { coherentRidePreferences } from '@/lib/ridePreferences';
import { useLatestSave } from '@/lib/useLatestSave';
import { useRead, type Read } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

type Temperature = 'cool' | 'warm' | 'no_preference';

const TEMPERATURES: { value: Temperature; labelKey: string }[] = [
  { value: 'cool', labelKey: 'preferences.temp_cool' },
  { value: 'warm', labelKey: 'preferences.temp_warm' },
  { value: 'no_preference', labelKey: 'preferences.temp_no_preference' },
];

const NEEDS: { value: AccessibilityNeed; labelKey: string; detailKey: string }[] = [
  { value: 'wheelchair', labelKey: 'preferences.a11y_wheelchair', detailKey: 'preferences.a11y_wheelchair_desc' },
  { value: 'hearing_impaired', labelKey: 'preferences.a11y_hearing', detailKey: 'preferences.a11y_hearing_desc' },
  { value: 'visual_impaired', labelKey: 'preferences.a11y_visual', detailKey: 'preferences.a11y_visual_desc' },
  { value: 'service_animal', labelKey: 'preferences.a11y_service_animal', detailKey: 'preferences.a11y_service_animal_desc' },
  { value: 'extra_space', labelKey: 'preferences.a11y_extra_space', detailKey: 'preferences.a11y_extra_space_desc' },
];

interface Saved {
  enabled: boolean;
  profileId: string;
  prefs: RidePreferences;
}

async function readPreferences(userId: string): Promise<Saved> {
  const [enabled, profile] = await Promise.all([
    readFeatureFlag('ride_preferences_enabled'),
    customerService.ensureProfile(userId),
  ]);
  return { enabled, profileId: profile.id, prefs: coherentRidePreferences(profile.ride_preferences) };
}

/**
 * What the driver sees after accepting (customer_profiles.ride_preferences),
 * the same fields as the app's screen. /book sends them with the ride. Each
 * change is saved at once.
 */
export default function RidePreferencesPage() {
  const { t } = useTranslation('common');
  const { userId } = useSessionUserId();
  const saved = useRead(userId, readPreferences);
  return (
    <AccountPage title={t('preferences.title')} lead={t('preferences.desc')}>
      {saved.failed ? (
        <WebErrorState onRetry={saved.reload} retrying={saved.busy} />
      ) : !saved.data ? (
        <WebSkeletonRows count={4} />
      ) : !saved.data.enabled ? (
        <WebEmptyState icon="settings" title={t('coming_soon')} description={t('web.ride_preferences_coming_soon_desc')} />
      ) : (
        <Preferences saved={saved.data} change={saved.change} />
      )}
    </AccountPage>
  );
}

function Preferences({ saved: { profileId, prefs }, change }: { saved: Saved; change: Read<Saved>['change'] }) {
  const { t } = useTranslation('common');
  const show = (next: RidePreferences) => change((now) => ({ ...now, prefs: next }));
  const save = useLatestSave<RidePreferences>(
    (next) => customerService.updateProfile(profileId, { ride_preferences: next }),
    show,
  );

  function set(changed: Partial<RidePreferences>) {
    const next = { ...prefs, ...changed };
    show(next);
    void save.push(next, prefs);
  }

  const needs = prefs.accessibility_needs ?? [];
  return (
    <>
      <Group title={t('web:account.preferences_ride')}>
        <List>
          {/* Quiet and "conversation welcome" contradict each other: the driver would
              see both chips. Turning one on turns the other off (TG-136). */}
          <SwitchRow
            icon="quiet"
            title={t('preferences.quiet_mode')}
            detail={t('preferences.quiet_mode_desc')}
            on={!!prefs.quiet_mode}
            onChange={(on) => set({ quiet_mode: on, ...(on ? { conversation_ok: false } : {}) })}
          />
          <SwitchRow
            icon="chat"
            title={t('preferences.conversation_ok')}
            detail={t('preferences.conversation_ok_desc')}
            on={!!prefs.conversation_ok}
            onChange={(on) => set({ conversation_ok: on, ...(on ? { quiet_mode: false } : {}) })}
          />
          <SwitchRow
            icon="bag"
            title={t('preferences.luggage_trunk')}
            detail={t('preferences.luggage_trunk_desc')}
            on={!!prefs.luggage_trunk}
            onChange={(on) => set({ luggage_trunk: on })}
          />
        </List>
      </Group>
      <Group title={t('preferences.temperature')}>
        <Choices
          hidden
          label={t('preferences.temperature')}
          options={TEMPERATURES.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
          value={prefs.temperature ?? 'no_preference'}
          onChange={(temperature) => set({ temperature })}
        />
      </Group>
      <Group title={t('preferences.accessibility_title')} note={t('preferences.accessibility_desc')}>
        <List>
          {NEEDS.map(({ value, labelKey, detailKey }) => (
            <ChoiceRow
              key={value}
              title={t(labelKey)}
              detail={t(detailKey)}
              chosen={needs.includes(value)}
              onChoose={() => set({ accessibility_needs: needs.includes(value) ? needs.filter((need) => need !== value) : [...needs, value] })}
            />
          ))}
        </List>
      </Group>
      <SaveStatus state={save.state} />
    </>
  );
}
