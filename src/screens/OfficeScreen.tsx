import React, { useState } from 'react';
import { gateway } from '../api/gateway.ts';
import { Card, Choice, Message, Reads } from '../components/ui';
import { dayKey, dayStart, weekStart } from '../field/worktime.ts';
import type { Auth, Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import { checkJobs, flaggedTotal } from '../office/billing.ts';
import type { BillingFlag } from '../office/billing.ts';
import { useNow, useReading } from '../state/browser.ts';

type Week = 'this' | 'last';

const FLAG_TEXT: Record<BillingFlag, TextKey> = {
  match: 'desk.match',
  over: 'desk.over',
  under: 'desk.under',
  unknown: 'desk.unknown',
};
const FLAG_BADGE: Record<BillingFlag, string> = { match: 'badge-stored', over: 'badge-look', under: 'badge-waiting', unknown: 'badge-waiting' };

const OfficeScreen: React.FC<{ person: Person; getToken: Auth['getToken'] }> = ({ person, getToken }) => {
  const { t, format } = useLanguage();
  const [week, setWeek] = useState<Week>('this');
  const monday = weekStart(useNow(60_000));
  const start = week === 'this' ? monday : dayStart(monday, -7);
  const from = dayKey(start);
  const to = dayKey(dayStart(start, 6));

  const [billing, reloadBilling] = useReading(async () => gateway.billing(from, to, await getToken()), [from, to, person.id]);
  const [crew, reloadCrew] = useReading(async () => gateway.performance(from, to, await getToken()), [from, to, person.id]);
  const number = (value: number | null) => (value === null ? t('connect.notSaid') : String(value));

  return (
    <div className="screen">
      <h1>{t('desk.title')}</h1>
      <p className="lead">{t('desk.lead')}</p>
      <Choice
        label={t('desk.week', { day: format.day(start) })}
        value={week}
        onChange={setWeek}
        options={[{ value: 'this', label: t('desk.thisWeek') }, { value: 'last', label: t('desk.lastWeek') }]}
      />
      <div className="columns">
        <Card title={t('desk.billing')}>
          <p className="help">{t('desk.billingLead')}</p>
          <Reads reading={billing} onRetry={reloadBilling} loading={t('connect.asking')} notConnected={t('desk.billingNotConnected')}>
            {(result) => {
              const jobs = checkJobs(result.items);
              if (jobs.length === 0) return <p>{t('desk.billingNone')}</p>;
              const flagged = flaggedTotal(jobs);
              return (
                <>
                  <Message tone={flagged > 0 ? 'info' : 'good'}>
                    {flagged > 0 ? t('desk.differ', { count: flagged }) : t('desk.allMatch')}
                  </Message>
                  {jobs.map((job) => (
                    <div key={job.id} className="bill-job">
                      <h3>{job.title}</h3>
                      <p className="help">{job.id}</p>
                      <ul className="rows">
                        {job.lines.map((line) => (
                          <li key={line.task}>
                            <div className="row-top">
                              <strong>{line.task}</strong>
                              <span className={`badge ${FLAG_BADGE[line.flag]}`}>{t(FLAG_TEXT[line.flag], { count: Math.abs(line.difference ?? 0) })}</span>
                            </div>
                            <span>{t('desk.numbers', { billed: number(line.billed), logged: number(line.logged) })}</span>
                            {line.by.length > 0 && (
                              <span className="help">{line.by.map((who) => `${who.name} ${who.qty}`).join(' · ')}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </>
              );
            }}
          </Reads>
        </Card>
        <Card title={t('desk.crew')}>
          <p className="help">{t('desk.crewLead')}</p>
          <Reads reading={crew} onRetry={reloadCrew} loading={t('connect.asking')} notConnected={t('desk.crewNotConnected')}>
            {(result) => (result.items.length === 0 ? <p>{t('desk.crewNone')}</p> : (
              <ul className="rows">
                {result.items.map((one) => (
                  <li key={one.name}>
                    <strong>{one.name}</strong>
                    <span>{t('desk.crewLine', {
                      days: number(one.daysWorked),
                      hours: one.hours === null ? t('connect.notSaid') : format.hours(one.hours),
                      logs: number(one.logs),
                    })}</span>
                    {one.looks !== null && one.looks > 0 && <span className="look-line">{t('desk.crewLooks', { count: one.looks })}</span>}
                  </li>
                ))}
              </ul>
            ))}
          </Reads>
        </Card>
      </div>
    </div>
  );
};

export default OfficeScreen;
