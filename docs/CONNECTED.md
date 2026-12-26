# What is connected, and what is not

Read from the gateway's code on 2026-12-26: its `main` branch, and its
field-records pull request (#163, read at `6854fe5`), which is not merged. The
app's live tests were run against that pull request's code on one machine.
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
| Punch without a location (no `lat`, no `lng`) | Refused: `lat` is required | **Stored**, and named `no_place` in the answer's `flags` | "Stored by the office" and "The office kept this mark." On `main`: "The office did not take this", with the reason, and the punches after it still go. |
| Mark on a punch added without a sign-in (`without_sign_in`) | Not read | **Stored and named back.** A punch marked `not_mine` or `not_asked` is held at zero hours and starts or ends no shift until the office settles it. | "The office kept this mark." The phone starts and ends no shift with such a punch either. A punch the worker says is **not** theirs is sent only once the office has shown that it keeps the mark; until then: "Held, not sent", with the words to tell the office. |
| Daily log: `POST /v1/dailylog` | Answers, **stores nothing** | Stored once per `client_id` | As answered |
| Log photo: `POST /v1/dailylog/{log_id}/photos` | **No route** | Stored | A photo stays on the phone until the office says it stored it. Then its copy on the phone is removed. |
| Lead's signature: `POST /v1/dailylog/{log_id}/approve` | Answers "not approved", changes nothing | Refuses a sign-in that is not a reviewer's (403). For a reviewer it answers "not approved" and changes nothing. | "The office system did not store the signature. This log is NOT signed." |
| Voice note of a log: `POST /v1/dailylog/{log_id}/voice` | **No route** | **No route** | The note stays on the phone, and the screen says so |
| Request or message to the office: `POST /v1/requests` | **No route** | **No route** | Before the form: "Not connected yet. … the office will NOT see what you write here." After it: "Kept on this phone. Not at the office yet." |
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
2. **The mark on a punch added without a sign-in, and the hold,** are in the
   field-records work as of `6854fe5`. "A punch that is not the worker's"
   below says how the phone uses them, and the one thing that would make it
   surer.
3. **Why there is no location.** The field-records work keeps a punch without
   `lat` and `lng` and names `no_place`. The phone knows whether the worker
   turned location off or the phone could not tell, and sends neither today,
   because the gateway has no field for it.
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

## A punch that is not the worker's

Somebody can press a punch on a phone whose app was only closed. The phone
marks every such punch, and asks the worker at the next sign-in whether it was
theirs. The names below are the gateway's own, from its field-records work.

**What the phone sends.** On `POST /v1/timeclock` and
`POST /v1/timeclock/switch`, one more field in the body:

| `without_sign_in` | Meaning | What the gateway's field-records work does |
|---|---|---|
| left out | Pressed by a signed-in worker. | Nothing more. |
| `"mine"` | Pressed without a sign-in. The worker signed in afterwards and said it was theirs. | Counts. Names `without_sign_in` in the answer's `flags`. |
| `"not_mine"` | The worker said it was **not** theirs. | Stored, `on_hold: true`, counts for no hours, starts and ends no shift, waits for a reviewer. Names `not_mine` and `without_sign_in`. |
| `"not_asked"` | The worker signed in and did not answer within two minutes. | As `not_mine`, named `not_asked`, unless the gateway is set to count it. |

The value is fixed at the first try, so one `client_id` always arrives with
one value.

**The hold on the phone.** A gateway that does not read the field would store
a `not_mine` punch as plain hours. So the phone sends one only after the
office has shown that it keeps the mark, in either of two ways:

1. `GET /v1/timeclock/punches`, the worker's own punches read back, answers
   live with at least one punch, and every punch has the key
   `sent.without_sign_in` (null when the punch carried no mark). A gateway
   that does not read the field has no such key.
2. An answer that stored a punch from this phone named `without_sign_in` in
   its `flags`.

Until then the punch stays on the phone in the state `held`. It is shown on
Today and Clock with the words the worker should say to the office, counts for
nothing in the phone's own hours and clock, is counted by the sign-out
warning, and is never removed. The phone asks again at every sending run. Once
the office has shown that it keeps the mark, the held punch goes back to
waiting and is sent once, with its own `client_id`, the time it was pressed
and `without_sign_in: "not_mine"`.

**What the gateway could still add.** A worker with no punch at the office in
the last fourteen days gives the read-back nothing to tell from, and a
`not_mine` punch then waits on the phone until the worker's next stored punch.
One field on `GET /v1/timeclock/status` would end that wait:
`"keeps_without_sign_in": true`. The phone does not read it today.

Two questions are the owner's and are not settled here: whether two minutes
is the right wait before a punch goes as `"not_asked"`, and whether the
gateway should count such a punch.
