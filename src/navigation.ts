export type Screen = 'home' | 'clock' | 'log' | 'files' | 'team' | 'chat' | 'learn' | 'me' | 'notes' | 'private' | 'office';

/** The screens with a tab of their own. The others are opened from Home. */
export const TAB_SCREENS: readonly Screen[] = ['home', 'clock', 'log', 'files', 'team', 'chat'];
export const tabOf = (screen: Screen): Screen => (TAB_SCREENS.includes(screen) ? screen : 'home');

/** Names used in addresses, including the ones older home-screen shortcuts open. */
const BY_NAME: Record<string, Screen> = {
  home: 'home',
  dashboard: 'home',
  clock: 'clock',
  timeclock: 'clock',
  log: 'log',
  dailylog: 'log',
  files: 'files',
  team: 'team',
  teams: 'team',
  chat: 'chat',
  learn: 'learn',
  knowledgebuilder: 'learn',
  me: 'me',
  notes: 'notes',
  private: 'private',
  office: 'office',
};

export function screenFrom(search: string): Screen {
  const name = new URLSearchParams(search).get('screen') ?? '';
  return Object.hasOwn(BY_NAME, name) ? BY_NAME[name] : 'home';
}

export const addressOf = (screen: Screen): string => (screen === 'home' ? '/' : `/?screen=${screen}`);
