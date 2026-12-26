import { useMemo, useState } from 'react';
import { applyLocalUpdates } from '../../app/actions';
import { useApp, useNow, useOutbox, useRemote, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import { ageText, minutesSince } from '../../core/brief';
import { formatDuration } from '../../core/clock';
import type { CrewFact, Decision, Item, ItemUpdatePayload } from '../../core/types';
import { Chips, ClipButton, RemotePhoto, SavedCopyNote, Shell, TextBox } from '../parts';

const URGENCY_ORDER = { now: 0, today: 1, tomorrow: 2 } as const;

export function sortInbox(items: Item[]): Item[] {
  return [...items].sort(
    (a, b) =>
      Number(b.needsDecision && !b.decision) - Number(a.needsDecision && !a.decision) ||
      URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency] ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export function update(payload: ItemUpdatePayload) {
  return runtime.enqueue('itemUpdate', payload);
}

/** Voice notes and photos attached to an item, loaded only when asked for. */
export function ItemFiles({ item }: { item: Item }) {
  const t = useT();
  const [show, setShow] = useState(false);
  if (!item.attachmentIds.length) return null;
  // The item does not say which file is which, so each is tried as audio on tap and photos load on demand.
  return (
    <div className="stack">
      {item.attachmentIds.map((id) => (
        <FileOf key={id} id={id} show={show} />
      ))}
      {!show && (
        <button className="btn small ghost" onClick={() => setShow(true)} data-testid="item-files">
          {t('inbox.photo')} / {t('voice.note')} ({item.attachmentIds.length})
        </button>
      )}
    </div>
  );
}

function FileOf({ id, show }: { id: string; show: boolean }) {
  const [kind, setKind] = useState<'photo' | 'voice' | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  if (!show) return null;
  if (!kind) {
    void runtime.api
      .getBlob(`/v1/attachments/${id}`)
      .then((b) => {
        setBlob(b);
        setKind(b.type.startsWith('audio') ? 'voice' : 'photo');
      })
      .catch(() => undefined);
    return null;
  }
  if (kind === 'voice') {
    return (
      <div className="clip">
        <ClipButton load={async () => blob ?? undefined} />
      </div>
    );
  }
  return <RemotePhoto id={id} />;
}

export function DecisionButtons({ item }: { item: Item }) {
  const t = useT();
  return (
    <div className="stack" data-testid="decision-buttons">
      {(['yes', 'no', 'call'] as Decision[]).map((d) => (
        <button key={d} className={`btn ${d === 'yes' ? 'go' : ''}`} onClick={() => void update({ itemId: item.id, decision: d, status: d === 'call' ? 'working' : 'done' })} data-testid={`decide-${d}`}>
          {t(`decision.${d}`)}
        </button>
      ))}
    </div>
  );
}

function ItemCard({ item, now }: { item: Item; now: Date }) {
  const t = useT();
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState('');
  const canDecide = app.me?.role === 'owner' || app.me?.role === 'office';
  const waitingDecision = item.needsDecision && !item.decision;

  const toggle = () => {
    if (!open && item.status === 'sent') void update({ itemId: item.id, status: 'seen' });
    setOpen(!open);
  };
  const act = (status: 'working' | 'done') => {
    void update({ itemId: item.id, status, reply: reply.trim() || undefined });
    setReply('');
  };

  return (
    <article className={`card ${item.urgency === 'now' && item.status !== 'done' ? 'hot' : ''} ${waitingDecision ? 'gold' : ''}`} data-testid="inbox-item" data-id={item.id} data-status={item.status}>
      <button className="stack" style={{ all: 'unset', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 8 }} onClick={toggle} aria-expanded={open} data-testid="inbox-open">
        <div className="row wrap">
          {item.status !== 'done' && <span className={`tag ${item.urgency}`}>{t(`urgency.${item.urgency}`)}</span>}
          {waitingDecision && <span className="tag decision">{t('inbox.needsDecision')}</span>}
          <span className={`tag ${item.status}`}>{t(`status.${item.status}`)}</span>
        </div>
        <div className="job-name">{t(`cat.${item.type}.${item.category}`)}</div>
        <div className="muted">
          {item.by.name}
          {item.jobName ? ` · ${item.jobName}` : ''} · {t('inbox.ago', { age: ageText(minutesSince(item.createdAt, now), t) })}
        </div>
        {item.qty !== undefined && <div><b>{t('inbox.qty', { n: item.qty })}</b></div>}
        {item.text && <div className="quote" lang={item.lang}>{item.text}</div>}
      </button>
      {item.decision && (
        <div className="note">
          <b>{t('sent.decision')}:</b> {t(`decision.${item.decision}`)}
          {item.decidedBy ? ` · ${item.decidedBy}` : ''}
        </div>
      )}
      {item.reply && (
        <div className="note">
          <b>{t('sent.reply')}:</b> {item.reply}
          {item.replyBy ? ` · ${item.replyBy}` : ''}
        </div>
      )}
      {open && (
        <>
          <ItemFiles item={item} />
          {item.status !== 'done' && (
            <>
              {waitingDecision && canDecide && <DecisionButtons item={item} />}
              <TextBox label={t('inbox.reply', { name: item.by.name })} value={reply} onChange={setReply} rows={2} testid="inbox-reply" />
              <div className="seg">
                {item.status !== 'working' && (
                  <button className="btn" onClick={() => act('working')} data-testid="inbox-working">
                    {t('inbox.working')}
                  </button>
                )}
                <button className="btn go" onClick={() => act('done')} data-testid="inbox-done">
                  {t('inbox.done')}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </article>
  );
}

export function CrewList({ crew }: { crew: CrewFact[] }) {
  const t = useT();
  return (
    <section className="card" data-testid="crew">
      <h2 className="h2">{t('inbox.crew')}</h2>
      {crew.map((c) => (
        <div className="row wrap" key={c.id}>
          <b style={{ minWidth: 70 }}>{c.name}</b>
          <span className="grow muted">
            {c.status === 'in' ? t('crew.in', { time: t.time(c.since!) }) : c.status === 'out' ? t('crew.out', { dur: formatDuration(c.minutesToday) }) : t('crew.none')}
            {c.jobName ? ` · ${c.jobName}` : ''}
          </span>
          {c.status !== 'none' && <span className={`tag ${c.logIn ? 'done' : ''}`}>{t(c.logIn ? 'crew.log' : 'crew.noLog')}</span>}
        </div>
      ))}
    </section>
  );
}

export function Inbox() {
  const t = useT();
  const app = useApp();
  const entries = useOutbox();
  const now = useNow();
  const remote = useRemote<{ asOf: string; items: Item[]; crew: CrewFact[] }>('/v1/office/inbox', 20_000);
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const items = useMemo(() => applyLocalUpdates(remote.data?.items ?? [], entries, app.me?.displayName ?? ''), [remote.data, entries, app.me]);
  const open = sortInbox(items.filter((i) => i.status !== 'done'));
  const closed = items.filter((i) => i.status === 'done');
  const list = tab === 'open' ? open : closed;
  const speech = open.length
    ? open.map((i) => `${i.by.name}${i.jobName ? t('brief.at', { job: i.jobName }) : ''}: ${t(`cat.${i.type}.${i.category}`)}. ${t(`urgency.${i.urgency}`)}. ${i.text}`).join(' ')
    : t('inbox.none');

  return (
    <Shell route="inbox" speech={speech}>
      <h1 className="h1">{t('inbox.title')}</h1>
      <Chips
        seg
        options={[
          { value: 'open', label: `${t('inbox.open')} (${open.length})` },
          { value: 'closed', label: `${t('inbox.closed')} (${closed.length})` },
        ]}
        value={tab}
        onChange={setTab}
        testid="inbox-tab"
      />
      <SavedCopyNote remote={remote} />
      {remote.data && list.length === 0 && <p className="muted">{t(tab === 'open' ? 'inbox.none' : 'inbox.noneClosed')}</p>}
      {list.map((i) => (
        <ItemCard key={i.id} item={i} now={now} />
      ))}
      {remote.data?.crew && <CrewList crew={remote.data.crew} />}
    </Shell>
  );
}
