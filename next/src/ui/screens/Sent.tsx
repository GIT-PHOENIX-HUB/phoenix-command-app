import { useApp, useOutbox, useRemote, useT } from '../../app/hooks';
import { runtime } from '../../app/runtime';
import type { T } from '../../core/i18n';
import type { AttachmentMeta, ClockPayload, Item, ItemPayload, MyRecord, OutboxEntry } from '../../core/types';
import { IconCamera, IconCheck, IconClock, IconHand, IconList, IconMic, IconPen, IconSend } from '../icons';
import { Shell } from '../parts';

export function entryTitle(e: OutboxEntry, t: T): string {
  switch (e.kind) {
    case 'clock':
      return t(`kind.${(e.payload as ClockPayload).action}`);
    case 'attachment':
      return t(`kind.${(e.payload as AttachmentMeta).type}`);
    case 'item': {
      const p = e.payload as ItemPayload;
      return `${t(`type.${p.type}`)}: ${t(`cat.${p.type}.${p.category}`)}`;
    }
    default:
      return t(`kind.${e.kind}`);
  }
}

function EntryIcon({ e }: { e: OutboxEntry }) {
  if (e.local?.thumb) return <img src={e.local.thumb} alt="" />;
  switch (e.kind) {
    case 'clock':
      return <IconClock />;
    case 'dailylog':
      return <IconList />;
    case 'attachment':
      return (e.payload as AttachmentMeta).type === 'photo' ? <IconCamera /> : <IconMic />;
    case 'item':
      return (e.payload as ItemPayload).type === 'handoff' ? <IconSend /> : <IconHand />;
    case 'logSign':
      return <IconPen />;
    default:
      return <IconCheck />;
  }
}

export function Sent() {
  const t = useT();
  const app = useApp();
  const entries = useOutbox();
  const record = useRemote<MyRecord>('/v1/me/record', 30_000);
  const serverItems = new Map<string, Item>((record.data?.items ?? []).map((i) => [i.id, i]));
  const mine = entries.filter((e) => e.ownerId === app.me?.id).sort((a, b) => b.seq - a.seq);
  const others = runtime.outbox.othersPending().length;

  const statusOf = (e: OutboxEntry): string => {
    if (e.state !== 'sent') return e.state;
    if (e.kind === 'item') return serverItems.get(e.id)?.status ?? 'sent';
    return 'sent';
  };

  const speech = mine
    .slice(0, 8)
    .map((e) => t('sent.spoken', { what: entryTitle(e, t), status: t(`status.${statusOf(e)}`) }))
    .join(' ');

  return (
    <Shell route="sent" speech={speech || t('sent.none')}>
      <h1 className="h1">{t('sent.title')}</h1>
      {others > 0 && <p className="note warn">{t.n('sent.others', others)}</p>}
      {mine.length === 0 && <p className="muted">{t('sent.none')}</p>}
      <div className="card" hidden={mine.length === 0}>
        {mine.map((e) => {
          const status = statusOf(e);
          const item = e.kind === 'item' ? serverItems.get(e.id) : undefined;
          const text = e.kind === 'item' ? (e.payload as ItemPayload).text : undefined;
          return (
            <div className="list-item" key={e.id} data-testid="sent-entry" data-kind={e.kind} data-status={status}>
              <div className="ico">
                <EntryIcon e={e} />
              </div>
              <div className="grow stack" style={{ gap: 6 }}>
                <div className="row">
                  <b className="grow">{entryTitle(e, t)}</b>
                  <span className={`tag ${status}`}>{t(`status.${status}`)}</span>
                </div>
                <div className="muted small">{t.time(e.kind === 'clock' ? (e.payload as ClockPayload).timestamp : e.createdAt)}</div>
                {text && <div className="quote">{text}</div>}
                {item?.decision && (
                  <div className="note" data-testid="sent-decision">
                    <b>{t('sent.decision')}:</b> {t(`decision.${item.decision}`)}
                    {item.decidedBy ? ` · ${item.decidedBy}` : ''}
                  </div>
                )}
                {item?.reply && (
                  <div className="note" data-testid="sent-reply">
                    <b>{t('sent.reply')}:</b> {item.reply}
                    {item.replyBy ? ` · ${item.replyBy}` : ''}
                  </div>
                )}
                {e.state === 'rejected' && (
                  <>
                    <p className="note warn">
                      {t('sent.rejectedHelp')} <span className="muted">({e.lastError})</span>
                    </p>
                    <button className="btn small" onClick={() => void runtime.outbox.retry(e.id).then(runtime.kick)}>
                      {t('sent.retry')}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Shell>
  );
}
