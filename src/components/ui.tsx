import React, { useId, useState } from 'react';
import { AlertTriangle, Check, Copy, RotateCw } from 'lucide-react';
import type { ReadResult } from '../api/contracts.ts';
import type { Problem, ProblemKind } from '../api/errors.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { copyText } from '../state/browser.ts';
import type { Reading } from '../state/browser.ts';
import { officeKeeps } from '../field/leaving.ts';
import { notTakenYet } from '../field/timeclock.ts';
import type { Punch, Sendable, SendState } from '../field/types.ts';

type Look = 'primary' | 'plain' | 'quiet' | 'dark';

export const Button: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look; big?: boolean }> = ({
  look = 'plain', big = false, className = '', type = 'button', ...rest
}) => (
  <button type={type} className={`btn btn-${look}${big ? ' btn-big' : ''} ${className}`.trim()} {...rest} />
);

export const Card: React.FC<{ title?: string; aside?: React.ReactNode; className?: string; children: React.ReactNode }> = ({
  title, aside, className = '', children,
}) => (
  <section className={`card ${className}`.trim()}>
    {title && (
      <div className="card-head">
        <h2>{title}</h2>
        {aside}
      </div>
    )}
    {children}
  </section>
);

export const Field: React.FC<{
  label: string;
  help?: string;
  aside?: React.ReactNode;
  children: (ids: { id: string; 'aria-describedby'?: string }) => React.ReactNode;
}> = ({ label, help, aside, children }) => {
  const id = useId();
  const helpId = `${id}-help`;
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      {help && <p id={helpId} className="help">{help}</p>}
      {children({ id, ...(help ? { 'aria-describedby': helpId } : {}) })}
    </div>
  );
};

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      <div className="choice-row">
        {options.map((option) => (
          <label key={option.value} className={option.value === value ? 'on' : ''}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            {option.value === value && <Check size={18} aria-hidden="true" />}
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const Message: React.FC<{ tone: 'info' | 'warn' | 'good'; children: React.ReactNode }> = ({ tone, children }) => (
  <div className={`message message-${tone}`} role={tone === 'warn' ? 'alert' : 'status'}>{children}</div>
);

export const CopyButton: React.FC<{ text: () => string; look?: Look; big?: boolean; children: React.ReactNode }> = ({
  text, look, big, children,
}) => {
  const { t } = useLanguage();
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <>
      <Button look={look} big={big} onClick={async () => setCopied(await copyText(text()))}>
        <Copy size={20} aria-hidden="true" /> {children}
      </Button>
      {copied !== null && <Message tone={copied ? 'good' : 'warn'}>{copied ? t('clock.copied') : t('clock.copyFailed')}</Message>}
    </>
  );
};

/** Shown first while the office has not taken one of the punches, however many others it stored. `HandIn` is the calmer one. */
export const HandInPunches: React.FC<{ punches: Punch[]; now: Date }> = ({ punches, now }) => {
  const { t, format } = useLanguage();
  const left = notTakenYet(punches, now);
  if (left.length === 0) return null;
  const times = left.map((punch) => format.dayTime(punch.at)).join('; ');
  return <div className="hand-in"><Message tone="warn">{t('clock.handInNow', { times })}</Message></div>;
};

/** Shown until the office has said it stores this kind of record. */
export const HandIn: React.FC<{ records: Sendable[]; kind: 'clock' | 'log' }> = ({ records, kind }) => {
  const { t } = useLanguage();
  if (officeKeeps(records)) return null;
  return <div className="hand-in"><Message tone="info">{t(kind === 'clock' ? 'clock.handIn' : 'log.handIn')}</Message></div>;
};

/** Said while something is only on this phone. */
export const OnlyHereNote: React.FC<{ count: number; lasting: boolean | null }> = ({ count, lasting }) => {
  const { t } = useLanguage();
  return count > 0 ? <p className="help">{t(lasting === false ? 'sync.mayClear' : 'sync.doNotClear')}</p> : null;
};

export const LookBadge: React.FC = () => {
  const { t } = useLanguage();
  return <span className="badge badge-look">{t('look.badge')}</span>;
};

export const STATE_TEXT: Record<SendState, TextKey> = {
  needs_place: 'state.needs_place',
  waiting: 'state.waiting',
  received: 'state.received',
  stored: 'state.stored',
  refused: 'state.refused',
  local: 'state.local',
  held: 'state.held',
};

export const StateBadge: React.FC<{ state: SendState }> = ({ state }) => {
  const { t } = useLanguage();
  return <span className={`badge badge-${state}`}>{t(STATE_TEXT[state])}</span>;
};

const PROBLEM_TEXT: Record<ProblemKind, TextKey> = {
  offline: 'problem.offline',
  timeout: 'problem.timeout',
  signin: 'problem.signin',
  refused: 'problem.refused',
  invalid: 'problem.invalid',
  conflict: 'problem.conflict',
  busy: 'problem.busy',
  down: 'problem.down',
  missing: 'problem.missing',
  unreadable: 'problem.unreadable',
};

export const problemKey = (problem: Problem): TextKey => PROBLEM_TEXT[problem.kind];

/**
 * The read routes take the gateway's own token, which this app must never
 * hold. Their 401 means "not open to phones", not "your sign-in ended".
 */
export const readProblemKey = (problem: Problem): TextKey => (
  problem.kind === 'signin' && problem.status === 401 ? 'problem.closed' : PROBLEM_TEXT[problem.kind]
);

export const ProblemDetail: React.FC<{ problem: Problem }> = ({ problem }) => {
  const line = [problem.detail, problem.code, problem.requestId].filter(Boolean).join(' · ');
  return line ? <p className="detail" lang="en">{line}</p> : null;
};

export const ReadProblem: React.FC<{ problem: Problem; onRetry: () => void }> = ({ problem, onRetry }) => {
  const { t } = useLanguage();
  return (
    <div className="read-problem">
      <p><AlertTriangle size={20} aria-hidden="true" /> {t(readProblemKey(problem))}</p>
      <Button look="quiet" onClick={onRetry}><RotateCw size={18} aria-hidden="true" /> {t('problem.retry')}</Button>
    </div>
  );
};

/** True when the gateway has no such route, or answered without live data behind it. */
export function isNotConnected<T>(reading: Reading<ReadResult<T>>): boolean {
  return (reading.status === 'problem' && reading.problem.kind === 'missing')
    || (reading.status === 'ready' && !reading.data.known);
}

/** Said in place of data the office does not send yet. Nothing is shown in its place. */
export const NotConnected: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useLanguage();
  return (
    <div className="not-connected" role="status">
      <p><strong>{t('connect.not')}</strong></p>
      <p>{children}</p>
    </div>
  );
};

/** One read from the office, in each of the states it can be in. `children` is drawn only for a live answer. */
export function Reads<T>({ reading, onRetry, loading, notConnected, children }: {
  reading: Reading<ReadResult<T>>;
  onRetry: () => void;
  loading: string;
  notConnected: string;
  children: (result: ReadResult<T>) => React.ReactNode;
}) {
  if (reading.status === 'loading') return <p className="help">{loading}</p>;
  if (isNotConnected(reading)) return <NotConnected>{notConnected}</NotConnected>;
  if (reading.status === 'problem') return <ReadProblem problem={reading.problem} onRetry={onRetry} />;
  return <>{children(reading.data)}</>;
}
