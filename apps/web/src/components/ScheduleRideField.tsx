'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { serverNowMs } from '@tricigo/api';
import {
  defaultScheduleAt, scheduleFromField, scheduleLimits, schedulePriceNote, scheduleProblem, scheduleToField, SCHEDULE_PRICE_NOTE_TEXT,
  SCHEDULE_PROBLEM_TEXT,
} from '@tricigo/utils';
import type { FareEstimate } from '@tricigo/types';
import './booking-fields.css';
import './part-card.css';

interface Props {
  scheduled: boolean;
  /** A `datetime-local` value on Cuba's clock, whatever the browser's zone. */
  value: string;
  onChange: (scheduled: boolean, value: string) => void;
  /** The price of this hour, once there is one: the field says which weather it uses. */
  estimate?: Pick<FareEstimate, 'surge_multiplier' | 'weather_source'> | null;
}

/** "Programar viaje" on /book (TG-90): the day and the hour of the pickup, in Cuba's time. */
export function ScheduleRideField({ scheduled, value, onChange, estimate }: Props) {
  const { t } = useTranslation('common');
  const now = serverNowMs();
  const { min, max } = scheduleLimits(now);
  const problem = scheduled ? scheduleProblem(scheduleFromField(value), now) : null;
  const note = schedulePriceNote(estimate);
  const toggleText = t('schedule.toggle', { defaultValue: 'Programar viaje' });

  return (
    <div className="part-group" style={{ marginTop: '0.5rem' }}>
      <label className="schedule-toggle">
        <input
          type="checkbox"
          checked={scheduled}
          onChange={(e) => onChange(e.target.checked, e.target.checked ? scheduleToField(defaultScheduleAt(serverNowMs())) : '')}
        />
        <span>{toggleText}</span>
      </label>
      {scheduled && (
        <>
          <div className="schedule-when">
            <input
              className="input-base"
              type="datetime-local"
              value={value}
              min={scheduleToField(min)}
              max={scheduleToField(max)}
              onChange={(e) => onChange(true, e.target.value)}
              aria-label={t('schedule.toggle_hint', { defaultValue: 'Elige el día y la hora de la recogida' })}
              aria-describedby="schedule-ride-notes"
              aria-invalid={problem !== null}
            />
            <span>{t('schedule.cuba_time', { defaultValue: 'Hora de Cuba' })}</span>
          </div>
          <p id="schedule-ride-notes" role={problem ? 'alert' : undefined} className={problem ? 'part-error' : 'schedule-note'}>
            {problem
              ? t(`schedule.${problem}`, { defaultValue: SCHEDULE_PROBLEM_TEXT[problem] })
              : t(`schedule.${note}`, { defaultValue: SCHEDULE_PRICE_NOTE_TEXT[note] })}
          </p>
        </>
      )}
    </div>
  );
}
