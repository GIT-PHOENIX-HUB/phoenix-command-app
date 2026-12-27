import React from 'react';
import {
  BookOpen, Building2, ChevronRight, Folder, Inbox, Lock, MessageCircle, NotebookPen, PenLine, PlugZap, Settings, TrendingUp, Users, Volume2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Role } from '../api/proposed-requests.ts';
import { useLanguage } from '../i18n/LanguageContext';
import type { TextKey } from '../i18n/translations.ts';
import type { Screen } from '../navigation.ts';

type Entry = { screen: Screen; text: TextKey; icon: LucideIcon };

const MINE: Entry[] = [
  { screen: 'chat', text: 'more.chat', icon: MessageCircle },
  { screen: 'files', text: 'files.title', icon: Folder },
  { screen: 'team', text: 'team.title', icon: Users },
  { screen: 'learn', text: 'learn.title', icon: BookOpen },
  { screen: 'me', text: 'me.title', icon: TrendingUp },
  { screen: 'notes', text: 'notes.title', icon: NotebookPen },
  { screen: 'private', text: 'more.private', icon: Lock },
];
const OFFICE: Entry[] = [
  { screen: 'inbox', text: 'inbox.title', icon: Inbox },
  { screen: 'sign', text: 'sign.title', icon: PenLine },
  { screen: 'brief', text: 'brief.title', icon: Volume2 },
  { screen: 'office', text: 'desk.title', icon: Building2 },
];

const List: React.FC<{ entries: Entry[]; onGo: (screen: Screen) => void }> = ({ entries, onGo }) => {
  const { t } = useLanguage();
  return (
    <ul className="more">
      {entries.map(({ screen, text, icon: Icon }) => (
        <li key={screen}>
          <button type="button" onClick={() => onGo(screen)}>
            <span className="more-icon"><Icon size={24} aria-hidden="true" /></span>
            <span className="file-name">{t(text)}</span>
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
};

interface MoreScreenProps {
  /** Null until the office says who this is. Then a technician is not shown the office's screens. */
  role: Role | null;
  onGo: (screen: Screen) => void;
  onSettings: () => void;
}

const MoreScreen: React.FC<MoreScreenProps> = ({ role, onGo, onSettings }) => {
  const { t } = useLanguage();
  return (
    <div className="screen">
      <h1>{t('more.title')}</h1>
      <section className="group">
        <h2>{t('more.mine')}</h2>
        <List entries={MINE} onGo={onGo} />
      </section>
      {role !== 'tech' && (
        <section className="group">
          <h2>{t('more.office')}</h2>
          {role === null && <p className="help">{t('more.officeHelp')}</p>}
          <List entries={OFFICE} onGo={onGo} />
        </section>
      )}
      <section className="group">
        <h2>{t('more.app')}</h2>
        <ul className="more">
          <li>
            <button type="button" onClick={() => onGo('connected')}>
              <span className="more-icon"><PlugZap size={24} aria-hidden="true" /></span>
              <span className="file-name">{t('link.title')}</span>
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </li>
          <li>
            <button type="button" onClick={onSettings}>
              <span className="more-icon"><Settings size={24} aria-hidden="true" /></span>
              <span className="file-name">{t('settings.title')}</span>
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </li>
        </ul>
      </section>
    </div>
  );
};

export default MoreScreen;
