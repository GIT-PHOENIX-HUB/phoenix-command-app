import React, { useEffect, useId, useRef } from 'react';
import { Check } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import type { JobRef } from '../field/types.ts';

interface JobPickerProps {
  value: JobRef | null;
  onChange: (job: JobRef | null) => void;
  scheduled: JobRef[];
  recent: JobRef[];
  /**
   * How often the worker has pressed on without a job, 0 for never. Each press says so right at the field,
   * brings the field and the words into view from wherever the button was, and takes a screen reader there.
   */
  missing?: number;
}

const JobPicker: React.FC<JobPickerProps> = ({ value, onChange, scheduled, recent, missing = 0 }) => {
  const { t } = useLanguage();
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!missing) return;
    field.current?.scrollIntoView({ block: 'center' });
    words.current?.focus({ preventScroll: true });
  }, [missing]);
  const scheduledIds = new Set(scheduled.map((job) => job.id));
  const groups = [
    { label: t('job.scheduled'), jobs: scheduled },
    { label: t('job.recent'), jobs: recent.filter((job) => !scheduledIds.has(job.id)) },
  ].filter((group) => group.jobs.length > 0);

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
        <div key={group.label} role="group" aria-label={group.label}>
          <p className="group-label">{group.label}</p>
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
