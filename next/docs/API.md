# What the app asks the gateway for

Two calls already exist in the current app and are kept as they are. The rest is a proposal: today only the stand-in server (`mock-server/server.mjs`) answers them, with sample data.

Every call carries the person's sign-in token (`Authorization: Bearer …`). The browser holds no key or secret. The gateway must check the token and decide what the person may see: the app hiding a screen is not security.

## The one rule that makes "no duplicates" true

Every write carries `Idempotency-Key: <id>`. The id is made on the phone when the person makes the entry and never changes.

**The gateway must keep one record per person per id.** If the same id arrives again, it answers as it did the first time (ideally with `Idempotent-Replay: true` or `"duplicate": true`) and stores nothing new. The phone re-sends whenever it did not hear an answer, so this will happen on every weak-signal day.

How the phone reads an answer:

| Answer | The phone |
|---|---|
| 2xx | marks the entry sent |
| 401 | keeps everything, asks the person to sign in again |
| 408, 425, 429, 5xx, or no answer | keeps everything, tries again later |
| any other 4xx | marks that one entry "not accepted", shows it to the person, carries on |

## Existing calls (unchanged)

**`POST /v1/timeclock`** — `{ action: "clock_in" | "clock_out", timestamp, location: {lat,lng}|null, note? }`
Added, optional: `jobId`, `clientId` (same as the idempotency key), `location.accuracy`.
`timestamp` is when the person tapped, which can be hours before it arrives.

**`POST /v1/dailylog`** — `{ date, technicianName, jobAddress, phase, completedWork[], incompleteWork[], notes, materialNeeded, techSignature, leadSignature, photos[], timestamp }`
Added, optional: `jobId`, `clientId`, `voiceNoteIds[]`, `lang`.
Two things differ from the current screen and need a yes from Shane:
- `leadSignature` arrives empty. The lead signs later with `POST /v1/dailylog/{id}/sign`.
- A log may be a voice note only: empty work rows plus `voiceNoteIds`.

## Proposed calls

| Call | Who | What |
|---|---|---|
| `GET /v1/meta` | anyone | `{ sample: boolean }`. The app shows the SAMPLE DATA banner when true. |
| `GET /v1/me` | signed in | `{ id, displayName, role }`, role one of `tech`, `lead`, `office`, `owner`. The gateway decides the role. `id` should be the Microsoft account's object id, so entries made before the gateway was first reachable still belong to the same person. |
| `GET /v1/jobs/today` | signed in | `{ asOf, jobs: [{ id, name, address, phase, start, note? }] }`: the person's jobs today. |
| `POST /v1/attachments` | signed in | Raw photo or audio bytes. Details in header `X-Phoenix-Meta` (URL-encoded JSON: `id, type, mime, capturedAt, jobId?, caption?, durationSec?, lang?`). |
| `GET /v1/attachments/{id}` | owner of the file, or lead/office/owner | The bytes. |
| `POST /v1/items` | signed in | A request or hand-off: `{ id, type: help|material|handoff, category, urgency: now|today|tomorrow, jobId?, qty?, text, lang, attachmentIds[], needsDecision, createdAt }`. |
| `POST /v1/items/{id}/status` | lead/office/owner | `{ status?: seen|working|done, reply?, decision?: yes|no|call }`. Status only moves forward. |
| `POST /v1/dailylog/{id}/sign` | lead/office/owner | The lead's signature. |
| `GET /v1/me/record` | signed in | Everything held about this person today: `{ punches, logs, attachments, items }`. This is the transparency screen; it must be complete. |
| `GET /v1/office/inbox` | lead/office/owner | `{ items, crew }`. |
| `GET /v1/office/logs` | lead/office/owner | Today's daily logs. |
| `GET /v1/brief/today` | office/owner | Counted facts for the brief: `{ crew[], photos, voiceNotes, finished[], items[] }`. The app turns them into sentences. |

Category codes are listed in `src/ui/screens/ItemForm.tsx`; their names in both languages are in `src/core/i18n/`.

Not used by this app: `/v3/chat` (the chat window was left out on purpose).
