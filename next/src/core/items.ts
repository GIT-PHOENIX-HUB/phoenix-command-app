import type { Item, ItemUpdatePayload, OutboxEntry } from './types';

const URGENCY_ORDER = { now: 0, today: 1, tomorrow: 2 } as const;

export function sortInbox(items: Item[]): Item[] {
  return [...items].sort(
    (a, b) =>
      Number(b.needsDecision && !b.decision) - Number(a.needsDecision && !a.decision) ||
      URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency] ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

/** Show the office person's own not-yet-sent answers on top of what the server returned. */
export function applyLocalUpdates(items: Item[], entries: OutboxEntry[], myName: string): Item[] {
  const order = ['sent', 'seen', 'working', 'done'];
  const updates = entries.filter((e) => e.kind === 'itemUpdate' && e.state === 'queued').map((e) => e.payload as ItemUpdatePayload);
  if (!updates.length) return items;
  return items.map((item) => {
    let out = item;
    for (const u of updates) {
      if (u.itemId !== item.id) continue;
      out = { ...out };
      if (u.status && order.indexOf(u.status) > order.indexOf(out.status)) out.status = u.status;
      if (u.reply) {
        out.reply = u.reply;
        out.replyBy = myName;
      }
      if (u.decision) {
        out.decision = u.decision;
        out.decidedBy = myName;
      }
    }
    return out;
  });
}
