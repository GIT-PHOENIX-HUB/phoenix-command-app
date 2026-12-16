import type { JobRef } from './types.ts';

export const cleanJob = (job: JobRef | null): JobRef | null => (
  job && job.id.trim() ? { id: job.id.trim(), title: job.title.trim() } : null
);

export const jobName = (job: JobRef | null): string => {
  if (!job) return '';
  return job.title && job.title !== job.id ? `${job.title} (${job.id})` : job.id;
};
