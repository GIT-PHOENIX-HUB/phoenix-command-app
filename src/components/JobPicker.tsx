import React, { useEffect, useId, useRef } from 'react';
import { Check } from 'lucide-react';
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
  /**
   * How often the worker has pressed on without a job, 0 for never. Each press says so right at the field,
   * brings the field and the words into view from wherever the button was, and takes a screen reader there.
   */
  missing?: number;
}

const JobPicker: React.FC<JobPickerProps> = ({ value, onChange, scheduled, recent, schedule = 'ready', missing = 0 }) => {
  const { t } = useLanguage();
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!missing) return;
    field.current?.scrollIntoView({ block: 'center' });
    words.current?.focus({ preventScroll: true });
  }, [missing]);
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
      <div className="field" ref={field}>
        <div className="field-head"><label htmlFor={id}>{t('job.type')}</label></div>
        <input
          id={id}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={100}
          aria-invalid={missing > 0}
          aria-describedby={missing ? `${id}-missing` : undefined}
          value={value?.id ?? ''}
          onChange={(event) => {
            const typed = event.target.value;
            onChange(typed.trim() ? { id: typed, title: '' } : null);
          }}
        />
        {missing > 0 && <p id={`${id}-missing`} ref={words} tabIndex={-1} className="look-line job-missing" role="alert">{t('clock.rule.job_needed')}</p>}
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
                <strong>{value?.id === job.id && <Check size={18} aria-hidden="true" />}{job.title || job.id}</strong>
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
