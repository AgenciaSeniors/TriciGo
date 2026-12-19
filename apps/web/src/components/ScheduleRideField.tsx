'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { serverNowMs } from '@tricigo/api';
import {
  defaultScheduleAt, scheduleFromField, scheduleLimits, scheduleProblem, scheduleToField, SCHEDULE_PROBLEM_TEXT,
} from '@tricigo/utils';

interface Props {
  scheduled: boolean;
  /** A `datetime-local` value on Cuba's clock, whatever the browser's zone. */
  value: string;
  onChange: (scheduled: boolean, value: string) => void;
}

/** "Programar viaje" on /book (TG-90): the day and the hour of the pickup, in Cuba's time. */
export function ScheduleRideField({ scheduled, value, onChange }: Props) {
  const { t } = useTranslation('common');
  const now = serverNowMs();
  const { min, max } = scheduleLimits(now);
  const problem = scheduled ? scheduleProblem(scheduleFromField(value), now) : null;
  const toggleText = t('schedule.toggle', { defaultValue: 'Programar viaje' });

  return (
    <div style={{ marginTop: '0.75rem' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={scheduled}
          onChange={(e) => onChange(e.target.checked, e.target.checked ? scheduleToField(defaultScheduleAt(serverNowMs())) : '')}
        />
        <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{toggleText}</span>
      </label>
      {scheduled && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem' }}>
            <input
              type="datetime-local"
              value={value}
              min={scheduleToField(min)}
              max={scheduleToField(max)}
              onChange={(e) => onChange(true, e.target.value)}
              aria-label={t('schedule.toggle_hint', { defaultValue: 'Elige el día y la hora de la recogida' })}
              aria-describedby="schedule-ride-notes"
              aria-invalid={problem !== null}
              style={{
                flex: 1,
                minWidth: 0,
                padding: '0.5rem',
                borderRadius: '0.5rem',
                border: `1px solid ${problem ? 'var(--error)' : 'var(--border)'}`,
                background: 'var(--bg-page)',
                color: 'var(--text-primary)',
                fontSize: '0.85rem',
                boxSizing: 'border-box',
              }}
            />
            <span style={{ flexShrink: 0, fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              {t('schedule.cuba_time', { defaultValue: 'Hora de Cuba' })}
            </span>
          </div>
          <p
            id="schedule-ride-notes"
            role={problem ? 'alert' : undefined}
            style={{ margin: '0.35rem 0 0', fontSize: '0.8rem', color: problem ? 'var(--error)' : 'var(--text-secondary)' }}
          >
            {problem
              ? t(`schedule.${problem}`, { defaultValue: SCHEDULE_PROBLEM_TEXT[problem] })
              : t('schedule.price_note', { defaultValue: 'El precio es el de esa hora y no cambia.' })}
          </p>
        </>
      )}
    </div>
  );
}
