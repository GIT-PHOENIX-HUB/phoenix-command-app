import { useMemo } from 'react';
import { applyLocalUpdates } from '../../app/actions';
import { useApp, useNow, useOutbox, useRemote, useSpeaker, useT } from '../../app/hooks';
import { briefToSpeech, composeBrief } from '../../core/brief';
import type { BriefFacts } from '../../core/types';
import { IconSpeaker, IconStop } from '../icons';
import { SavedCopyNote, Shell } from '../parts';
import { CrewList, DecisionButtons, ItemFiles } from './Inbox';

/** The owner's view: the day in a few plain sentences, and one button to hear them. */
export function Brief() {
  const t = useT();
  const app = useApp();
  const now = useNow(60_000);
  const entries = useOutbox();
  const remote = useRemote<BriefFacts>('/v1/brief/today', 60_000);
  const speaker = useSpeaker('brief');
  const brief = useMemo(() => {
    if (!remote.data) return null;
    const facts = { ...remote.data, items: applyLocalUpdates(remote.data.items, entries, app.me?.displayName ?? '') };
    return composeBrief(facts, t, now);
  }, [remote.data, entries, app.me, t, now]);
  const canDecide = app.me?.role === 'owner' || app.me?.role === 'office';

  return (
    <Shell route="brief">
      <h1 className="h1">{t('brief.title')}</h1>
      <SavedCopyNote remote={remote} />
      {brief && (
        <>
          {speaker.available && (
            <button className={`btn huge ${speaker.speaking ? 'armed' : 'primary'}`} onClick={() => speaker.toggle(briefToSpeech(brief, t))} aria-pressed={speaker.speaking} data-testid="brief-listen">
              {speaker.speaking ? <IconStop size={36} /> : <IconSpeaker size={36} />}
              {speaker.speaking ? t('common.stop') : t('common.listen')}
            </button>
          )}
          {remote.savedAt && !remote.stale && <div className="muted small">{t('common.asOf', { time: t.time(remote.savedAt) })}</div>}

          <section className="card" data-testid="brief-today">
            <h2 className="h2">{t('brief.today')}</h2>
            <ul className="brief-list">
              {brief.today.map((s, i) => (
                <li className="brief-line" key={i}>{s}</li>
              ))}
            </ul>
          </section>

          <section className={`card ${brief.stuck.length ? 'hot' : ''}`} data-testid="brief-stuck">
            <h2 className="h2">{t('brief.stuck')}</h2>
            <ul className="brief-list">
              {brief.stuck.length === 0 && <li className="brief-line muted">{t('brief.stuck.none')}</li>}
              {brief.stuck.map((s, i) => (
                <li className="brief-line" key={i}>{s.text}</li>
              ))}
            </ul>
          </section>

          <section className={`card ${brief.decide.length ? 'gold' : ''}`} data-testid="brief-decide">
            <h2 className="h2">{t('brief.decide')}</h2>
            {brief.decide.length === 0 && <p className="brief-line muted">{t('brief.decide.none')}</p>}
            {brief.decide.map((d) => (
              <div className="stack" key={d.item.id} data-testid="brief-decision">
                <p className="brief-line">{d.text}</p>
                {d.item.text && <p className="quote" lang={d.item.lang}>{d.item.text}</p>}
                <ItemFiles item={d.item} />
                {canDecide && <DecisionButtons item={d.item} />}
              </div>
            ))}
          </section>

          <CrewList crew={remote.data!.crew} />
        </>
      )}
    </Shell>
  );
}
