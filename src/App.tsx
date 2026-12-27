import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { gateway } from './api/gateway.ts';
import { Shell } from './components/Shell';
import ConfirmPunches from './components/ConfirmPunches';
import HeldPunches from './components/HeldPunches';
import SettingsPanel from './components/SettingsPanel';
import SignInFirst from './components/SignInFirst';
import SyncBar, { PressAnswer } from './components/SyncBar';
import type { SyncPart } from './components/SyncBar';
import { Button } from './components/ui';
import { emptyLog, isStarted, recentJobs } from './field/log.ts';
import { isOwnerKey, isShut, lastSignedOut, offlineOwner, openFor, shutFor } from './field/owner.ts';
import type { JobRef } from './field/types.ts';
import { dayKey } from './field/worktime.ts';
import { useAuth } from './hooks/useAuth';
import type { Auth, Person } from './hooks/useAuth';
import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { addressOf, screenFrom } from './navigation.ts';
import type { Screen } from './navigation.ts';
import AskScreen, { answersReadUpTo } from './screens/AskScreen';
import type { AskView } from './screens/AskScreen';
import BriefScreen from './screens/BriefScreen';
import ChatScreen, { useConversation } from './screens/ChatScreen';
import ClockScreen from './screens/ClockScreen';
import ConnectedScreen from './screens/ConnectedScreen';
import InboxScreen from './screens/InboxScreen';
import MoreScreen from './screens/MoreScreen';
import SignScreen from './screens/SignScreen';
import FilesScreen from './screens/FilesScreen';
import HomeScreen from './screens/HomeScreen';
import LearnScreen from './screens/LearnScreen';
import LogScreen from './screens/LogScreen';
import MeScreen, { useGoals } from './screens/MeScreen';
import NotesScreen from './screens/NotesScreen';
import OfficeScreen from './screens/OfficeScreen';
import PrivateScreen from './screens/PrivateScreen';
import SignInScreen from './screens/SignInScreen';
import TeamScreen from './screens/TeamScreen';
import { useDisplay, useNow, useOnline, useReading } from './state/browser.ts';
import type { Display } from './state/browser.ts';
import { useDraft } from './state/useDraft.ts';
import { useField } from './state/useField.ts';
import { useRequestDraft } from './state/useRequestDraft.ts';
import { requestRoute, routeAsked, unreadAnswers } from './field/requests.ts';

const Entry: React.FC = () => {
  const { t } = useLanguage();
  const auth = useAuth();
  const online = useOnline();
  const display = useDisplay();
  /** The worker somebody is going on as without a sign-in, and the number of that visit. Gone when the app is closed. */
  const [working, setWorking] = useState<{ person: Person; visit: string } | null>(null);
  const [, lookAgain] = useReducer((count: number) => count + 1, 0);

  // Read on every draw: a sign-out shuts this window even when another one did it.
  const signedIn = auth.person && !isShut(localStorage, auth.person.id) ? auth.person : null;
  const offline = working && !isShut(localStorage, working.person.id) ? working : null;
  const person = signedIn ?? offline?.person ?? null;

  const signedInId = signedIn?.id;
  const signedInName = signedIn?.name;
  useEffect(() => {
    if (!signedInId || !signedInName) return;
    openFor(localStorage, { id: signedInId, name: signedInName });
    setWorking(null);
  }, [signedInId, signedInName]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (isOwnerKey(event.key)) lookAgain(); };
    const onVisible = () => lookAgain();
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const signIn = async () => {
    const done = await auth.signIn();
    lookAgain();
    return done;
  };
  const signOut = async () => {
    if (!person) return;
    shutFor(localStorage, person); // First, so nothing that goes wrong after it leaves the records open.
    setWorking(null);
    lookAgain();
    if (auth.person) await auth.signOut().catch(() => undefined);
  };

  if (person) {
    return (
      <Workday
        key={person.id}
        person={person}
        visit={signedIn ? null : offline!.visit}
        auth={{ ...auth, person: signedIn, signIn, signOut }}
        online={online}
        display={display}
      />
    );
  }
  if (!auth.ready) return <p className="opening" role="status">{t('app.loading')}</p>;
  return (
    <SignInScreen
      online={online}
      lastPerson={offlineOwner(localStorage)}
      shut={lastSignedOut(localStorage)}
      onSignIn={signIn}
      onWorkOffline={(last) => setWorking({ person: last, visit: crypto.randomUUID() })}
    />
  );
};

interface WorkdayProps {
  person: Person;
  /** Null for a signed-in worker. See field/unsigned.ts. */
  visit: string | null;
  auth: Auth;
  online: boolean;
  display: [Display, (display: Display) => void];
}

const Workday: React.FC<WorkdayProps> = ({ person, visit, auth, online, display }) => {
  const signedIn = visit === null;
  const { t } = useLanguage();
  const [screen, setScreen] = useState<Screen>(() => screenFrom(window.location.search));
  const [settings, setSettings] = useState(false);
  /** Last week is on the screen, with hours the office has not answered about in this window. */
  const [unchecked, setUnchecked] = useState(false);
  const field = useField(person, auth.getToken, online, visit);
  const conversation = useConversation();
  const today = dayKey(useNow(60_000));

  const draft = useDraft(person.id, visit, () => (
    emptyLog({ name: person.name, job: field.state.job, now: new Date() })
  ));

  const { getToken } = auth;
  const [jobs, reloadJobs] = useReading(async () => gateway.jobs(today, await getToken()), [today, person.id, signedIn]);
  // Routes the gateway does not have yet. Each screen says "not connected" until it does.
  const [lesson, reloadLesson] = useReading(async () => gateway.lesson(today, await getToken()), [today, person.id, signedIn]);
  const [weather, reloadWeather] = useReading(async () => gateway.weather(today, await getToken()), [today, person.id, signedIn]);
  // The office says who may see its screens. Until it does, nobody is told they are an owner or a lead.
  const [me] = useReading(async () => gateway.me(await getToken()), [person.id, signedIn]);
  const role = me.status === 'ready' && me.data.known ? me.data.items[0]?.role ?? null : null;
  // Asked when the app opens, so a worker is told before writing a request that the office cannot take one.
  const [requestsAsked] = useReading(async () => gateway.myAnswers(await getToken()), [person.id, signedIn]);
  const route = requestRoute(field.requests, routeAsked(requestsAsked));
  const goals = useGoals(person.id);
  const requestDraft = useRequestDraft(person.id);
  const [askView, setAskView] = useState<AskView>('need');
  const scheduled = useMemo<JobRef[]>(() => (
    jobs.status === 'ready' && jobs.data.known ? jobs.data.items.map(({ id, title }) => ({ id, title })) : []
  ), [jobs]);
  const scheduleState = jobs.status === 'ready' && !jobs.data.known ? 'problem' : jobs.status;
  const recent = useMemo(
    () => recentJobs([...field.logs.map((log) => log.form.job), ...field.punches.map((punch) => punch.job)]),
    [field.logs, field.punches],
  );

  useEffect(() => {
    const onBack = () => setScreen(screenFrom(window.location.search));
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);
  const go = (next: Screen) => {
    if (next === screen) return;
    window.history.pushState(null, '', addressOf(next));
    field.clearNotice();
    setScreen(next);
    window.scrollTo(0, 0);
  };

  // One tap clocks in when there is one obvious job: the only one scheduled, or the last one worked.
  const likelyJob = scheduled.length === 1 ? scheduled[0] : scheduled.length === 0 ? recent[0] ?? null : null;
  const answersRead = screen === 'ask' && askView === 'mine' ? '\uffff' : answersReadUpTo(person.id);
  const ask = (view: AskView) => { setAskView(view); go('ask'); };

  const signInToSend = async () => {
    if (!signedIn) await auth.signIn();
    else await field.send({ ask: true });
  };

  const bar = (part: SyncPart) => <SyncBar field={field} draft={draft.form} onSignIn={() => void signInToSend()} unchecked={unchecked} part={part} />;
  // On the two screens with the clock's buttons nothing that comes and goes by itself stands above them.
  const clocks = screen === 'home' || screen === 'clock';

  return (
    <>
      <Shell
        screen={screen}
        onGo={go}
        onSettings={() => setSettings(true)}
        unsigned={signedIn ? null : { name: person.name, online, onSignIn: () => void auth.signIn() }}
        answers={unreadAnswers(field.requests, answersRead)}
        bar={bar(clocks ? 'lost' : 'all')}
      >
        {/* On every screen: it is the first thing the worker has to answer after signing in. */}
        <ConfirmPunches field={field} />
        {clocks && <HeldPunches field={field} />}
        {screen === 'home' && (
          <HomeScreen
            name={person.name}
            field={field}
            logHidden={draft.hidden}
            draftStarted={isStarted(draft.form) || draft.parked.length > 0}
            jobs={jobs}
            onReloadJobs={reloadJobs}
            lesson={lesson}
            onReloadLesson={reloadLesson}
            weather={weather}
            onReloadWeather={reloadWeather}
            goals={signedIn ? goals.rows : []}
            likelyJob={signedIn ? likelyJob : null}
            answersRead={answersRead}
            requestRoute={signedIn ? route : 'unknown'}
            onGo={go}
            onAsk={ask}
            way={bar('way')}
          />
        )}
        {screen === 'clock' && (
          <ClockScreen field={field} way={bar('way')} schedule={signedIn ? scheduleState : 'ready'} scheduled={scheduled} recent={recent} onUnchecked={setUnchecked} />
        )}
        {clocks && <PressAnswer field={field} />}
        {screen === 'log' && (
          <LogScreen
            person={person}
            field={field}
            draft={draft}
            scheduled={scheduled}
            recent={recent}
          />
        )}
        {screen === 'ask' && (signedIn
          ? <AskScreen person={person} field={field} draft={requestDraft} view={askView} route={route} onView={setAskView} scheduled={scheduled} recent={recent} />
          : <SignInFirst title={t('ask.needTitle')} />)}
        {screen === 'more' && <MoreScreen role={role} onGo={go} onSettings={() => setSettings(true)} />}
        {screen === 'inbox' && (signedIn ? <InboxScreen getToken={getToken} /> : <SignInFirst title={t('inbox.title')} />)}
        {screen === 'sign' && (signedIn ? <SignScreen person={person} today={today} getToken={getToken} /> : <SignInFirst title={t('sign.title')} />)}
        {screen === 'brief' && (signedIn ? <BriefScreen today={today} getToken={getToken} /> : <SignInFirst title={t('brief.title')} />)}
        {screen === 'connected' && (signedIn ? <ConnectedScreen field={field} getToken={getToken} /> : <SignInFirst title={t('link.title')} />)}
        {screen === 'files' && (signedIn ? <FilesScreen getToken={getToken} /> : <SignInFirst title={t('files.title')} />)}
        {screen === 'team' && (signedIn ? <TeamScreen getToken={getToken} /> : <SignInFirst title={t('team.title')} />)}
        {screen === 'chat' && (signedIn ? <ChatScreen conversation={conversation} /> : <SignInFirst title={t('chat.title')} />)}
        {screen === 'learn' && (signedIn
          ? <LearnScreen person={person} getToken={getToken} lesson={lesson} onReload={reloadLesson} onAsk={(question) => { conversation.ask(question); go('chat'); }} />
          : <SignInFirst title={t('learn.title')} />)}
        {screen === 'me' && (signedIn
          ? <MeScreen person={person} field={field} goals={goals} getToken={getToken} />
          : <SignInFirst title={t('me.title')} />)}
        {screen === 'notes' && (signedIn
          ? <NotesScreen person={person} current={field.state.job} scheduled={scheduled} recent={recent} />
          : <SignInFirst title={t('notes.title')} />)}
        {screen === 'private' && (signedIn
          ? <PrivateScreen person={person} online={online} />
          : <SignInFirst title={t('private.title')} />)}
        {screen === 'office' && (signedIn
          ? <OfficeScreen person={person} getToken={getToken} />
          : <SignInFirst title={t('desk.title')} />)}
      </Shell>
      {settings && (
        <SettingsPanel
          name={person.name}
          signedIn={signedIn}
          display={display[0]}
          onDisplay={display[1]}
          punches={field.punches}
          logs={field.logs}
          requests={field.requests}
          form={draft.form}
          onSignOut={() => void auth.signOut()}
          onClose={() => { field.uncover(); setSettings(false); }}
        />
      )}
    </>
  );
};

const Crashed: React.FC = () => {
  const { t } = useLanguage();
  return (
    <main className="opening" role="alert">
      <p>{t('app.crashed')}</p>
      <Button look="primary" big onClick={() => window.location.reload()}>{t('app.reload')}</Button>
    </main>
  );
};

class CrashGuard extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  render() {
    return this.state.crashed ? <Crashed /> : this.props.children;
  }
}

const App: React.FC = () => (
  <LanguageProvider>
    <CrashGuard>
      <Entry />
    </CrashGuard>
  </LanguageProvider>
);

export default App;
