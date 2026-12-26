import React, { useId, useRef } from 'react';
import { useLanguage } from '../i18n/LanguageContext';
import type { JobRef } from '../field/types.ts';

/** Whether today's schedule is being read, was read, or could not be. */
export type ScheduleState = 'loading' | 'ready' | 'problem';

interface JobPickerProps {
  value: JobRef | null;
  onChange: (job: JobRef | null) => void;
  scheduled: JobRef[];
  recent: JobRef[];
  schedule?: ScheduleState;
}

const JobPicker: React.FC<JobPickerProps> = ({ value, onChange, scheduled, recent, schedule = 'ready' }) => {
  const { t } = useLanguage();
  const id = useId();
  // Once the worker has seen this list without the schedule, the schedule gets room of one size, and nothing below it moves
  // under the finger when it comes: not the jobs used before, and not the button after them.
  const roomKept = useRef(false);
  if (schedule !== 'ready') roomKept.current = true;
  const room = roomKept.current;
  const scheduledIds = new Set(room ? [] : scheduled.map((job) => job.id));
  const groups = [
    { label: t('job.scheduled'), jobs: scheduled, room },
    { label: t('job.recent'), jobs: recent.filter((job) => !scheduledIds.has(job.id)), room: false },
  ].filter((group) => group.room || group.jobs.length > 0);
  const none = t(schedule === 'loading' ? 'home.jobsLoading' : schedule === 'problem' ? 'home.jobsUnknown' : 'home.jobsNone');

  return (
    <div className="job-picker">
      <div className="field">
        <div className="field-head"><label htmlFor={id}>{t('job.type')}</label></div>
        <input
          id={id}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={100}
          value={value?.id ?? ''}
          onChange={(event) => {
            const typed = event.target.value;
            onChange(typed.trim() ? { id: typed, title: '' } : null);
          }}
        />
      </div>
      {groups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label} className={group.room ? 'job-room' : undefined}>
          <p className="group-label">{group.label}</p>
          {group.jobs.length === 0 && <p className="help" role="status">{none}</p>}
          <div className="job-options">
            {group.jobs.map((job) => (
              <button
                key={job.id}
                type="button"
                className={`job-option${value?.id === job.id ? ' on' : ''}`}
                aria-pressed={value?.id === job.id}
                onClick={() => onChange(job)}
              >
                <strong>{job.title || job.id}</strong>
                {job.title && job.title !== job.id && <span>{job.id}</span>}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

export default JobPicker;
