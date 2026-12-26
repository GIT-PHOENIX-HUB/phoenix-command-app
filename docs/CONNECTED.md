# What is connected, and what is not

Read from the gateway's code on 2026-12-26: its `main` branch at `ef98269`,
which holds the field-records work. The app's live tests were run against that
code on one machine. Nothing in this file was checked against the running
office system, and this file does not say which code that system runs.

In the two tables below, "Before the field records" is the gateway's `main`
as it was until that work was merged, and "Gateway `main` now" is what it does
with it.

The app has the same list on the phone, under More, "What is connected". That
one is not written by hand: each line comes from the last answer the office
system gave that phone.

**One rule.** The app says "stored", "sent", "signed" or "the office has it"
only when the gateway's answer said so. Until the lines a person relies on say
"stored", hours and logs are handed in the usual way too. The app says this on
the clock and log screens.

## What the phone sends

| What | Before the field records | Gateway `main` now | What the app shows |
|---|---|---|---|
| Clock in, clock out, breaks: `POST /v1/timeclock` | Answers, **stores nothing** | Stored once per `client_id` | "Sent, not stored" or "Stored by the office", as answered |
| Job switch: `POST /v1/timeclock/switch` | **No route** (404) | Stored, both halves or neither | The switch stays on the phone and is tried again. The punches after it still go. |
| Punch without a location (no `lat`, no `lng`) | Refused: `lat` is required | **Stored**, and named `no_place` in the answer's `flags` | "Stored by the office" and "The office kept this mark." On `main`: "The office did not take this", with the reason, and the punches after it still go. |
| Mark on a punch added without a sign-in (`without_sign_in`) | Not read | **Stored and named back.** A punch marked `not_mine` or `not_asked` is held at zero hours and starts or ends no shift until the office settles it. | "The office kept this mark." The phone starts and ends no shift with such a punch either. A punch the worker says is **not** theirs is sent only once the office has shown that it keeps the mark; until then: "Held, not sent", with the words to tell the office. |
| Clock in the morning after a forgotten clock-out | Answers, **stores nothing** | **Stored. A new shift starts**, and the answer names the old one in `left_open`. A second clock-in on the same Colorado day is refused (409) as before. | "Your shift from … was never clocked out. It is still open, and no hours count for it until the office fixes it." See "The morning after a forgotten clock-out" below. |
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

| What | Before the field records | Gateway `main` now | What the app shows |
|---|---|---|---|
| The worker's own clock: `GET /v1/timeclock/status` | **No route** | Answers, with the shifts left open in `left_open` | Where the office's answer is newer than everything on the phone and says something else, the phone shows the office's and says that the two disagree. Without the route, a phone shows only its own punches. |
| The office's own record of a punch: `GET /v1/timeclock/punches` | **No route** | Answers | Asked when the office says an id was already used with other contents (409 `CONFLICT`): the phone then shows the punch as the office holds it. Also read when the app opens, when the worker's clock changes, and every ten minutes, with `from` set to the day 35 days before today by the phone's clock: a punch with `sent_late` in its `flags` is shown as "Sent late, check this time", also when it came from another phone. An answer whose own `from` is later than the day asked for is not used. |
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

1. **The field-records work is merged** into the gateway's `main`. It gives
   stored punches, job switches, logs and photos, reading the clock back, and
   jobs and files for a worker's sign-in. The running office system has to
   run that code.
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

Each punch is asked about by itself. The value is fixed at the first try. When
the worker answers only after a punch went out unanswered and no answer came
back, the punch is tried with the worker's answer under the same `client_id`.
A gateway that has the first one answers 409 `CONFLICT`; the phone then reads
its own punch back (`GET /v1/timeclock/punches`, found by `sent.client_id`),
shows it as the office holds it, and tells the worker that the answer did not
reach the office.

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

## The order punches go in

Punches build on each other, so they go strictly in the order they were
pressed. A try that ended with no answer may still have arrived, so nothing is
sent past it: the same punch goes first at the next run, under the same
`client_id` with the same contents. A punch the office refused (409
`STATE_MISMATCH`) while an earlier one had not arrived goes again by itself,
under the same `client_id`, as soon as the earlier one is stored. A route the
office does not have (404, 403) is passed over. So is one punch the office
itself has failed on (5xx, or an unreadable answer) at least five times over at
least half an hour: it is still tried first at every run, but the punches
behind it go on, and the gateway joins them if it arrives later. A request that
only timed out is never passed. From the third failure on, and after any
refusal, the clock tells the worker to hand in the hours of that day.

The phone keeps 16,384 characters of its storage back (`phoenix-reserve`). When
the browser has no more room, it gives up as much of that as the next punch
needs, so a full phone still writes down some twenty punches. Only a phone that
takes no write at all, or that was full before the app was first opened, keeps
a punch, and how far it got, in the open app and tells every other open window
of the app. The clock then says "Not saved" and not "Clocked out". The punch is
sent like any other.
When the app is closed before such a punch reached the office, the punch is
gone, and the phone has said so in plain words from the moment it was pressed.

## Notes to the office

Some things have to reach the office when no punch can carry them. The gateway
keeps nothing but punches, so a note is a punch it holds at zero hours:
`POST /v1/timeclock` with `action: "out"`, **no** `in_client_id`, and
`needs_look`. It ends no shift. The gateway answers `on_hold: true`, names it
`unmatched` or `inside_shift`, and names the mark on that day's line.

| Note | When | `needs_look` | `reason` | `client_id` | `punched_at` |
|---|---|---|---|---|---|
| A break is missing | The worker presses "A break or a punch is missing" | `missed` | `break_start` | new | the time of the press |
| Another punch is missing | The same | `missed` | left out | new | the time of the press |
| The phone's clock was wrong | The office has a punch without the mark, because the phone learned it only from the answer or later | `clock` | left out | the punch's, with `-clock` | the punch's |
| A punch was not taken | The office refused it as written (not a 409, which it notes itself), or keeps failing on it while it answers other requests | `missed` | left out | the punch's, with `-missed` | the punch's |

The last two are written by the phone, once for each punch. A field for a note
of its own would be clearer at the office than a held clock-out.

**What the office did to a punch is shown to the worker.** From the same list
the phone reads which punches the office set aside (`void`), corrected
(`corrected`, or a `punched_at` that is not the one sent) or added
(`source: "office"`). It says so on the punch, with the hours that count that
day, and counts the hours as the office does: `counts`, `on_hold`, and the
clock-in each clock-out names. The phone asks for the list from the day 35
days before today, by its own clock, which is more than the four weeks "Where
I stand" counts. The gateway gives up to 100 days in one answer. An answer that
does not say it starts on that day or earlier is not used, and the phone then
says that the office could not be asked. Every question has a number, and an
answer to an earlier question than the last one settled is dropped.

**What the office doubts is shown too.** A punch on that list that the office
holds or does not count (`on_hold`, or `counts` not true), or that a phone or
the office doubts (`needs_look`, `time_ahead`) until the office gives or
confirms its time, and a shift open for more than 14 hours, is named on its
day with the reason, on Clock and on "Where I stand", on every phone of the
worker. While there is one, no phone says that every punch is clean.

**A note is set aside, and never given a time.** When the office has read a
note and settled the hours, it sets the note aside. A note is stored as a
clock-out only because the gateway keeps nothing else, and nobody clocked out
at that moment. If the office gave it a time, it would be a real clock-out: it
would end the shift there, and the hours after it would be lost. The gateway
refuses that where the shift already has a clock-out. **While the shift is
still open it does not refuse:** it accepts "the time is right" on such a
note, the note then ends the shift at its own time, and in a test a day of
nine hours became four. So the office must not confirm or change the time of a
note while the worker is still clocked in. A missing break or punch is added as
its own punch, or the punch with the wrong time is corrected.

**What no note can say.** A punch pressed with no signal on a wrong clock, when
the app is then closed and the clock is right again before the punch is sent:
the phone has nothing to tell it by. The office sees "sent late, check the
time" on that punch, and the worker sees "Sent late, check this time" on it and
on its day, with what to do if the time is wrong. A right punch that was pressed
with no signal gets the same words. They change no hours.

## The phone's clock when nobody is signed in

The phone learns that its clock is wrong from the time in the office's answers
(`received_at`), and those need a sign-in. A punch pressed by somebody who is
not signed in, on a clock that is wrong and is right again before the punch is
sent, goes to the office with only "sent late" on it. In the made-up days of
`tests/live/days.js` that is seed 250: forty minutes too many count.

The app cannot notice this by itself. The gateway answers `GET /healthz`
without a sign-in, but with no time in it, and a browser on another address may
not read the `Date` header of an answer. Either of these on the gateway would
be enough, and the phone would then compare its clock before a punch without a
sign-in and mark the punch as it does for a signed-in worker:

1. `GET /healthz` also answers `"now": "<the gateway's time, ISO 8601 in UTC>"`.
2. Or the gateway sends `Access-Control-Expose-Headers: Date` to the app's
   address, on `/healthz` at least.

Until then the worker is asked at the next sign-in "Was this you?", and under
it stands: "If a time is wrong, tell the office." A clock that is wrong while
there is no signal at all (seed 920) can be noticed by nothing.

## The morning after a forgotten clock-out

**The rule at the gateway.** A clock-in (`POST /v1/timeclock`, `action: "in"`)
that lands on a shift still open is refused with 409 when that shift's clock-in
is on the same Colorado day (`America/Denver`). When it is on an earlier day,
the clock-in is stored and starts a new shift. The old shift stays open, counts
for no hours, is flagged `left_open` for the office, and no later punch of the
new shift ends it: a clock-out ends the clock-in it names in `in_client_id`.
The office settles the old shift by adding its clock-out.

**What the gateway answers.**

| Where | Field | Value |
|---|---|---|
| The 200 answer to that clock-in | `left_open` | `{"client_id": <the old clock-in's client_id, or null when the office added it>, "punched_at": <its time>, "job_id": <its job or null>}`. Left out of every other answer. A repeat carries it again. |
| `GET /v1/timeclock/status` | `left_open` | A list of the same objects, oldest first, one for every shift left open now. `[]` when there is none. |
| `GET /v1/timeclock/punches`, on the old clock-in | `flags`, `counts` | `left_open` among the flags, and `counts: false` |

**What the phone does.** While the open shift began on an earlier Colorado
day, the clock offers both: go on and clock out as always (somebody working
through the night), or "I forgot to clock out. Start a new shift". The new
shift is an ordinary clock-in with a new `client_id` and no extra field, so a
gateway from before this rule refuses it and the phone shows what the office
has. The old shift counts for nothing on the phone, as at the office, and the
phone tells the worker so until the office's status no longer lists it.

An app from before this rule clocks the old shift out first and then in, as it
always did; the gateway treats that as before (a shift over 14 hours is held at
zero until the office settles it).

**Shifts over 14 hours.** The gateway counts no hours for one until the office
settles it. The phone's own total does the same and marks the day.

