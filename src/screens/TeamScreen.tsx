import React from 'react';
import { MessagesSquare, NotebookPen } from 'lucide-react';
import { gateway } from '../api/gateway.ts';
import { Card, ReadProblem } from '../components/ui';
import type { Auth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { useReading } from '../state/browser.ts';

const TeamScreen: React.FC<{ getToken: Auth['getToken'] }> = ({ getToken }) => {
  const { t } = useLanguage();
  const [crew, reload] = useReading(async () => gateway.crew(await getToken()), []);
  return (
    <div className="screen">
      <h1>{t('team.title')}</h1>
      <div className="columns">
        <Card title={t('team.crew')}>
          {crew.status === 'loading' && <p className="help">{t('team.crewLoading')}</p>}
          {crew.status === 'problem' && <ReadProblem problem={crew.problem} onRetry={reload} />}
          {crew.status === 'ready' && !crew.data.known && <p>{t('team.crewUnknown')}</p>}
          {crew.status === 'ready' && crew.data.known && crew.data.items.length === 0 && <p>{t('team.crewNone')}</p>}
          {crew.status === 'ready' && crew.data.known && crew.data.items.length > 0 && (
            <ul className="rows">
              {crew.data.items.map((member) => (
                <li key={`${member.name}:${member.job}`}>
                  <strong>{member.name}</strong>
                  <span>{member.job || t('job.none')}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('team.apps')}>
          {/* App links, so nothing here points at a web address. */}
          <a className="btn btn-plain btn-big" href="msteams://"><MessagesSquare size={22} aria-hidden="true" /> {t('team.openTeams')}</a>
          <a className="btn btn-plain btn-big" href="onenote://"><NotebookPen size={22} aria-hidden="true" /> {t('team.openNotes')}</a>
          <p className="help">{t('team.appsHelp')}</p>
        </Card>
      </div>
    </div>
  );
};

export default TeamScreen;
