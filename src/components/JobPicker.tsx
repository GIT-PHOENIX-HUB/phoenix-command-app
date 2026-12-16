import React, { useId } from 'react';
import { useLanguage } from '../i18n/LanguageContext';
import type { JobRef } from '../field/types.ts';

interface JobPickerProps {
  value: JobRef | null;
  onChange: (job: JobRef | null) => void;
  scheduled: JobRef[];
  recent: JobRef[];
}

const JobPicker: React.FC<JobPickerProps> = ({ value, onChange, scheduled, recent }) => {
  const { t } = useLanguage();
  const id = useId();
  const scheduledIds = new Set(scheduled.map((job) => job.id));
  const groups = [
    { label: t('job.scheduled'), jobs: scheduled },
    { label: t('job.recent'), jobs: recent.filter((job) => !scheduledIds.has(job.id)) },
  ].filter((group) => group.jobs.length > 0);

  return (
    <div className="job-picker">
      <div className="field">
        <div className="field-head"><label htmlFor={id}>{t('job.type')}</label></div>
        <input
          id={id}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={200}
          value={value?.id ?? ''}
          onChange={(event) => {
            const typed = event.target.value;
            onChange(typed.trim() ? { id: typed, title: '' } : null);
          }}
        />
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

export const cleanJob = (job: JobRef | null): JobRef | null => (
  job && job.id.trim() ? { id: job.id.trim(), title: job.title.trim() } : null
);

export const jobName = (job: JobRef | null): string => {
  if (!job) return '';
  return job.title && job.title !== job.id ? `${job.title} (${job.id})` : job.id;
};

export default JobPicker;
