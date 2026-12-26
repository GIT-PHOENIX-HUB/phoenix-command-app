import React, { useState } from 'react';
import { PenLine } from 'lucide-react';
import { gateway } from '../api/gateway.ts';
import { Button, Card, Message, Reads } from '../components/ui';
import { dayFromKey } from '../field/worktime.ts';
import type { Auth, Person } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { useReading } from '../state/browser.ts';

/**
 * The lead signs the crew's logs here, from the lead's own phone. The
 * signature is the lead's sign-in: there is no name to type, so nobody can
 * sign for somebody else.
 */
const SignScreen: React.FC<{ person: Person; today: string; getToken: Auth['getToken'] }> = ({ person, today, getToken }) => {
  const { t, format } = useLanguage();
  const [logs, reload] = useReading(async () => gateway.logsToSign(today, await getToken()), [today]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const sign = async (id: string) => {
    setBusy(id);
    setFailed(null);
    try {
      if (await gateway.signLog(id, await getToken({ ask: true }))) reload();
      else setFailed(id);
    } catch {
      setFailed(id);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="screen">
      <h1>{t('sign.title')}</h1>
      <p className="lead">{t('sign.lead')}</p>
      <Reads reading={logs} onRetry={reload} loading={t('sign.loading')} notConnected={t('sign.notConnected')}>
        {(result) => (
          <>
            {result.items.length === 0 && <Card><p>{t('sign.none')}</p></Card>}
            {result.items.map((log) => {
              const day = dayFromKey(log.day);
              return (
                <article key={log.id} className="ticket">
                  <h2>{log.worker}</h2>
                  <p className="help">{[log.job, day ? format.day(day) : log.day, log.hours === null ? '' : format.hours(log.hours)].filter(Boolean).join(' · ')}</p>
                  {log.work && <p className="quote">{log.work}</p>}
                  {failed === log.id && <Message tone="warn">{t('sign.notStored')}</Message>}
                  {log.signedBy
                    ? <p className="signed"><PenLine size={18} aria-hidden="true" /> {t('sign.signedBy', { name: log.signedBy })}</p>
                    : (
                      <Button look="primary" big disabled={busy === log.id} onClick={() => void sign(log.id)}>
                        <PenLine size={20} aria-hidden="true" /> {t('sign.sign', { name: person.name })}
                      </Button>
                    )}
                </article>
              );
            })}
          </>
        )}
      </Reads>
    </div>
  );
};

export default SignScreen;
