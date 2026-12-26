# What is connected, and what is not

Read from the gateway's code on 2026-12-25: its `main` branch, and its
field-records branch (`night/field-records`), which is finished and not merged.
Nothing in this file was checked against the running office system.

The app has the same list on the phone, under More, "What is connected". That
one is not written by hand: each line comes from the last answer the office
system gave that phone.

**One rule.** The app says "stored", "sent", "signed" or "the office has it"
only when the gateway's answer said so. Until the lines a person relies on say
"stored", hours and logs are handed in the usual way too. The app says this on
the clock and log screens.

## What the phone sends

| What | Gateway `main` today | With the field-records branch | What the app shows |
|---|---|---|---|
| Clock in, clock out, breaks: `POST /v1/timeclock` | Answers, **stores nothing** | Stored once per `client_id` | "Sent, not stored" or "Stored by the office", as answered |
| Job switch: `POST /v1/timeclock/switch` | **No route** (404) | Stored, both halves or neither | The switch stays on the phone and is tried again. The punches after it still go. |
| Punch without a location (`no_location` in place of `lat`, `lng`) | Refused: `lat` is required | **Refused** (400, `lat` missing) | "The office did not take this", with the reason. The punches after it still go. |
| Mark on a punch added without a sign-in (`without_sign_in`) | Not read | **Not read.** The punch is stored and the mark is dropped. | "The office did not say it kept this mark" |
| Daily log: `POST /v1/dailylog` | Answers, **stores nothing** | Stored once per `client_id` | As answered |
| Log photo: `POST /v1/dailylog/{log_id}/photos` | **No route** | Stored | Photos stay on the phone until stored |
| Lead's signature: `POST /v1/dailylog/{log_id}/approve` | Answers "not approved", changes nothing | The same | "The office system did not store the signature. This log is NOT signed." |
| Voice note of a log: `POST /v1/dailylog/{log_id}/voice` | **No route** | **No route** | The note stays on the phone, and the screen says so |
| Request or message to the office: `POST /v1/requests` | **No route** | **No route** | "Kept on this phone. Not at the office yet." and "Call or text the office too." |
| Photo or voice note of a request | **No route** | **No route** | Stays on the phone |
| Answer to a request, from the office: `POST /v1/requests/{id}/answer` | **No route** | **No route** | "The office system did not store that answer." |
| Idea box: `POST /v1/improvements` | **No route** | **No route** | Stays on the phone, can be copied out |
| Chat: `POST /v3/chat` | Answers | Answers | The answer, or what went wrong |

## What the phone asks for

| What | Gateway `main` today | With the field-records branch | What the app shows |
|---|---|---|---|
| The worker's own clock: `GET /v1/timeclock/status` | **No route** | Answers | Without it, a second phone shows only its own punches, and says so |
| Today's jobs: `GET /v1/sf/jobs` | Takes the gateway's own token only, so a worker's sign-in is **refused** on a secured gateway | Takes a field worker's sign-in | Jobs, or "not open to phones"; a job number can always be typed |
| Who is working: `GET /v1/sf/crew/live` | The same refusal, and the route holds no live data | Takes the sign-in, still no live data | "Not known yet" |
| Files: `GET /v1/files/tree`, `/v1/files/file` | The same refusal | Takes a field worker's sign-in | Files, or the refusal |
| Who this is and their role: `GET /v1/me` | **No route** | **No route** | The office screens are listed for everyone and the gateway must refuse |
| Answers to my requests: `GET /v1/requests/mine` | **No route** | **No route** | No answer is shown |
| Office inbox: `GET /v1/office/inbox` | **No route** | **No route** | "Not connected yet" |
| Logs for a lead to sign: `GET /v1/office/logs` | **No route** | **No route** | "Not connected yet" |
| Owner's brief: `GET /v1/office/brief` | **No route** | **No route** | "Not connected yet" |
| Daily lesson, weather, review, billing check, crew counts | **No route** | **No route** | "Not connected yet" |

## What the gateway needs, in order

The request and answer shapes are in `src/api/contracts.ts`,
`src/api/proposed.ts` and `src/api/proposed-requests.ts`. Every write carries a
`client_id` made on the phone; the gateway keeps one record per person per
`client_id` and gives the same answer when it arrives again.

1. **Merge the field-records work.** It gives stored punches, job switches,
   logs and photos, reading the clock back, and jobs and files for a worker's
   sign-in.
2. **A punch without a location.** `POST /v1/timeclock` and
   `POST /v1/timeclock/switch` take `no_location: "denied" | "unavailable"` in
   place of `lat` and `lng`, keep the punch, and name `no_location` in the
   answer's `flags`.
3. **The mark on a punch added without a sign-in.** The same two routes keep
   `without_sign_in: "mine" | "not_mine" | "not_asked"` and name
   `without_sign_in` in the answer's `flags`. A punch marked `not_mine` should
   count for nothing until a person settles it.
4. **Who this is.** `GET /v1/me` answers `{ id, name, role }` with role `tech`,
   `lead`, `office` or `owner`, from the verified sign-in. Every route below
   must check the role itself.
5. **The lead's signature.** `POST /v1/dailylog/{log_id}/approve` stores the
   signer from the sign-in and answers `approved: true`.
   `GET /v1/office/logs?day=` lists the logs that sign-in may sign.
6. **Requests.** `POST /v1/requests`, `GET /v1/requests/mine`,
   `POST /v1/requests/{id}/answer`, `GET /v1/office/inbox`.
7. **Voice notes and request photos.** `POST /v1/dailylog/{log_id}/voice`,
   `POST /v1/requests/{id}/voice`, `POST /v1/requests/{id}/photos`, each with
   `?client_id=` and the file as the body.
8. **The brief.** `GET /v1/office/brief?day=` answers counted facts. The app
   turns them into sentences and adds nothing.
9. The seven routes in `src/api/proposed.ts`: lessons, weather, review, billing
   check, crew counts, idea box.
