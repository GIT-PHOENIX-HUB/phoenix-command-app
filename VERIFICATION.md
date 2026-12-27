# VERIFICATION.md — phoenix-command-app

## 2026-12-26: the fixes for the third independent review

Against the gateway's pull request #163 at `8a4d137`, now in its main code. Where this section and an older one below disagree, this one is right.

### What was run

| Check | Command | Result |
|---|---|---|
| Types, lint, tests | `npm run check` | clean, 327 tests passed |
| Real requests, against the gateway's code on this machine | `npm run test:live` | 25 passed, 2 of them named "NOT YET" |
| Made-up workers, seeds 4000 to 5999 and 6000 to 7999, each in 20 independent parts | `npm run test:days` | the table below |
| The third review's fixes on the screen, at 390 px with touch, in English and Spanish, with browser storage that is really full | `tests/browser/third-review.js` | passed |
| The second review's fixes on the screen | `tests/browser/second-review.js` | passed |
| Every screen in a browser | `npm run test:screens` | 20 walks of 17 screens, and the first review's fixes |
| The full browser walk | `tests/browser/walk.js` | 6 views, 32 screens each |
| Production build and its checks, with made-up settings | `npm run build`, `npm run verify:production` | passed |

### The findings

| Finding | Fixed how | Proved by |
|---|---|---|
| 1. A phone whose clock is wrong | A punch the office already has gets a note with the "phone clock" mark at the punch's own time. A repeated answer is read too. A try that never left the phone leaves the punch free to take the mark. After a jump every punch is marked until the office shows the clock is right. `notesOwed`, `markClock` in `src/field/timeclock.ts`; `src/field/clockwork.ts`; `src/field/clockwatch.ts` | `tests/third-review.test.js`, the "1:" tests; `third-review.js`, `slow-clock` |
| 2 and 3. A phone that does not know the shift | "A break or a punch is missing" on Today and Clock sends the office a note that changes no hours. `src/components/MissedPunch.tsx`, `noteFor` in `src/field/timeclock.ts` | the "2:" tests; `third-review.js`, `second-phone` |
| 4. A punch the office refuses or fails on | The clock says to hand in the hours after a refusal or three failures. After five failures over half an hour the punches behind it go on, and the office gets a note. `HandInPunches` in `src/components/ui.tsx`; `notTakenYet`, `officeKeepsFailing`; `mayPass` in `src/field/outbox.ts` | the "4:" tests; `third-review.js`, `office-fails` |
| The full phone | 16,384 characters are kept back and given up piece by piece. "Not saved" stands where "Clocked out" stood. `src/field/store.ts`; `ClockFace` in `src/screens/ClockScreen.tsx` | the "full phone" tests; `third-review.js`, `full-phone` and `not-saved` |

The unit tests were written first and seen to fail. `third-review.js` was written after the fixes.

### The made-up workers

`tests/live/judge.js` compares every stretch of time and its job. A flag excuses only the hours of the punch that carries it. `tests/judge.test.js` holds it to that. New in `days.js`: punches without a sign-in, a stranger's punches, two workers on one phone, a punch refused as written, a punch that fails every time, and storage that counts its room as a browser does. In a quarter of the full phones the storage takes no write at all.

| Seeds | Exact | Different, flagged at the office and on a phone | Flagged at the office, forgotten by the phone | Lost after "Not saved" | Wrong, no flag |
|---|---|---|---|---|---|
| 4000 to 5999, first run | 1,183 | 809 | 1 (5962) | 2 (4632, 4765) | 5 (4238, 4308, 5701, 5782, 5963) |
| 4000 to 5999, after the fixes those five led to | 1,183 | 812 | 1 (5962) | 3 (4632, 4765, 5701) | 1 (5782) |
| 6000 to 7999, first and only run | 1,147 | 846 | 0 | 6 (6039, 6162, 6725, 7070, 7300, 7694) | 1 (7714) |

- **5782, 7714, and the reviewer's 920:** a punch pressed with no signal on a wrong clock, the app closed, and the clock right again before the punch was sent. The phone has nothing to tell it by. The office sees "sent late, check the time" on that punch, which is not counted as a flag here.
- **Lost after "Not saved":** only phones that take no write at all, where the app was closed before the punch was sent.
- **4238:** the last punch of a worker failed every time, with nothing behind it. The note now goes as soon as the office answers anything else.
- **4308, 5963:** a second phone with old information said "already on that job". It now points to "A break or a punch is missing", and the made-up worker presses that.
- **5701:** a loss after "Not saved" that the simulator did not recognise as one.

Of the reviewer's twelve seeds, eleven are now exact or flagged; 920 is not. The simulator has changed, so a seed no longer plays out exactly as it did for the reviewer.

## 2026-12-26: the fixes for the second independent review, and the next-morning clock-in

Branch `claude/command-app-one`, with the gateway's pull requests #163 (next-morning clock-in) and #167 (office screen) as they stand beside it. Where this section and an older one below disagree, this one is right.

### What was run

| Check | Command | Result |
|---|---|---|
| Types, lint, tests | `npm run check` | clean, 296 tests passed |
| Real requests, against the gateway's field-records code on this machine | `npm run test:live` | 25 passed, 2 of them named "NOT YET" |
| Seeded working days, through the app's own clock and client, against the gateway's field-office code on this machine | `npm run test:days` (seeds 1 to 600) | 600 workers, 1188 days: 403 exact, 192 flagged at the office, on the office screen and on the phone, 5 lost with a full phone after it told the worker, 0 silent |
| The second review's fixes on the screen, at 390 px with touch, in English and Spanish, against the same gateway code | `tests/browser/second-review.js` | passed |
| Every screen in a browser | `npm run test:screens` | 20 walks of 17 screens, and the first review's fixes |
| The full browser walk, against the same gateway code | `tests/browser/walk.js` | 6 views, 32 screens each |
| Production build and its checks, with made-up settings | `npm run build`, `npm run verify:production` | passed |

### The findings

| Finding | Fixed how | Proved by |
|---|---|---|
| 1. One slow request dropped the rest of a shift | Punches go strictly in the order pressed. A try with no answer ends the run, and that punch goes first next time. A punch refused before an earlier one arrived goes again by itself, under the same id, when the earlier one is stored. `src/field/outbox.ts` (`inOrder`, `again`), `src/field/timeclock.ts` (`retryAfter`) | `tests/second-review.test.js`, the three "finding 1" tests |
| 2. "No, not me" left the phone and the office apart | The question covers a press that is never sent too. A press that rests on one the office holds does not stand on the phone either. `src/field/timeclock.ts` (`counted`), `src/field/unsigned.ts` | "finding 2" tests; `second-review.js`, part 3 |
| 3. An older punch blocked the clock-out on a full phone | A phone with no room carries the punch, and how far it got, in the open app (`carry` in `src/field/store.ts`). There is one way to the office for every punch. | "finding 3" test |
| 4. "Working" while the office had a break or a clock-out | Where the office's answer is newer than everything on the phone and says something else, the phone shows the office's, says so, and offers the buttons for it. A punch pressed then is marked "a punch is missing". `stateAtOffice` in `src/field/timeclock.ts`, `src/field/clockwork.ts` | "finding 4" tests; `second-review.js`, part 2 |
| 5. A late "Yes" was lost and shown as kept | The punch is tried with the real answer. If the office has the first one (409 `CONFLICT`), the phone reads its own punch back, shows what the office holds, and says the answer did not reach it. | "finding 5" tests; `gateway.live.js`, the read-back |
| 6. One answer covered every punch | Each punch, and each log, is answered for by itself, with its time, kind and job. `src/components/ConfirmPunches.tsx` | "finding 6" tests; `second-review.js`, part 3 |
| 7. A stored punch shown as "did not accept" | The same as 3: one way to the office, with the contents fixed at the first try. An id the office already holds is read back, never shown as refused. | "finding 7" tests |
| 8. The next-morning clock-in | While the open shift began on an earlier Colorado day the clock offers both: clock out as always, or start a new shift. The old shift counts for nothing and is named until the office settles it. | `tests/next-morning.test.js` (12 tests); `gateway.live.js`; `second-review.js`, part 1 |

Every unit test was written first and seen to fail. `second-review.js` and `days.js` were written after the fixes.

### The seeded days, and what they taught

`tests/live/days.js` makes one worker per seed work one to three days, and mixes requests that never leave, lost answers, slow answers, the app closed and opened, a second tab, a full phone, a second phone, a phone clock set wrong, a forgotten clock-out, night shifts, and days on both clock changes. The rule: the office's hours equal the hours worked, or the difference is flagged in the office's export, on its screen and on the phone. A seed with only signal trouble, closing the app and a second tab must be exact.

Seeds that failed on the way:

- **52, 56** (full phone, then the app opened again; two phones): a punch pressed after the phone had shown "the office disagrees" carried no mark. Now it says a punch is missing, to the office too.
- **65, 111, 165, 169, 231, 232**: the simulator's own mistake. It counted the worker's hours from the planned minute, not the moment of the press after a slow answer.
- **87** (two tabs, full phone): the second tab could not see the punch the first was carrying, and showed "Working" during a break. The app's windows now tell each other what the phone had no room for.
- **340, 459** (two phones): the simulator's worker gave up when the second phone, with no signal, offered no button. A person picks up the first phone, and now so does the simulator.
- **478** (phone clock set back with no signal): the punches still to be sent carried no mark. They are now marked when the clock is seen to change. A clock that was wrong while the app was closed, and right again before the punch was sent, cannot be seen by anybody.
- 40 seeds failed only the office-screen check while the simulator asked the screen for the wrong week.

**Still lost, 5 of 600 seeds (153, 452, 478, 561, 590):** a full phone said "did NOT keep this. Copy it or write it down", and the app was closed before that punch reached the office. Nothing can flag it afterwards.

**Not checked at all:** a real phone, iPhone Safari, a real Microsoft sign-in, a disk that is really full, the offline app cache, and the office's running system. The seeded days run the app's clock code and client without the screens; the screens were tried by `second-review.js` and the walks. The seeded days do not include punches pressed without a sign-in.

---

## 2026-12-26: the fixes for the independent review

Branch `claude/command-app-one`. Eight findings of the independent review of this branch, each with a test that failed before the fix. Where this section and an older one below disagree, this one is right.

### What was run

| Check | Command | Result |
|---|---|---|
| Types, lint, tests | `npm run check` | clean, 264 tests passed |
| Real requests, against the gateway's field-records pull request (#163) at `6854fe5`, on this machine | `npm run test:live` | 23 passed, 2 of them named "NOT YET" for what the gateway does not do |
| Every screen in a browser | `npm run test:screens` | 20 walks of 17 screens, then the eight fixes at 390 px with touch, in English and in Spanish |
| The full browser walk, against the same gateway code | `tests/browser/walk.js` | 6 views, 32 screens each |
| Production build and its checks | `npm run build`, `npm run verify:production`, with made-up settings | passed |
| The build refuses to run without the Azure tenant | `npm run build` with it unset | refused, as it should |

The gateway code ran with its own stand-ins for the model and Service Fusion, a made-up tenant, made-up workers and one made-up reviewer. It is not the office's running system.

### The findings

| Finding | Fixed how | Proved by |
|---|---|---|
| 1. Sign-in | Sign-in always asks for the password. A signed-in worker's token is renewed without a window. | `tests/signin.test.js` (6 tests); `tests/browser/review.js` part 1 |
| 2. "No, not me" was sent as plain hours | The punch is sent only to an office that has shown it keeps the mark, which then holds it at zero hours. Until then it is held on the phone, shown with the words to tell the office, and counts for nothing. `docs/CONNECTED.md` has the field, the values and the hold, in the gateway's own names. | `tests/held.test.js` (10 tests); `review.js` part 2; `gateway.live.js`, the two tests of the mark |
| 3. A double tap clocked out | Two taps with a pause of 0.6 seconds, on Today and on Clock. A tap inside the pause does nothing, the armed button goes back after 4 seconds, a held key does not count, and a screen reader hears the armed words. | `tests/confirm.test.js` (5 tests); `review.js` part 3; `walk.js` |
| 4. A punch on a full phone was never sent | It goes straight to the office under its own id with the time it was pressed. Each line says how far it got. The phone keeps it after all once there is room. | `tests/unkept.test.js` (6 tests); `review.js` part 4; `walk.js`, the full phone |
| 5. Lines that were no longer true | The phone reads the office's `no_place`. The live tests, `docs/CONNECTED.md`, the readme and the stand-in follow the gateway's pull request as it is now. | `tests/review-fixes.test.js` "review 1"; `gateway.live.js`, 23 passed; `review.js` part 5 |
| 6. A punch waited up to 20 seconds for a location | One read of at most 2 seconds, taken at once from a recent reading, and ended when the app leaves the screen. The punch request goes on when the app is closed while it is in the air. | `tests/place.test.js` (7 tests); `review.js` part 6 |
| 7. A request could be filled in before the app said it cannot go | The app asks the office when it opens. Today's tiles and the top of the form say "Not connected yet" first. | `tests/requests.test.js`, the route; `review.js` part 7 |
| 8. Photos at full size, never removed | A photo is made 2000 pixels on its long side when added. Its copy on the phone is removed only after the office said it stored it. | `tests/photo-space.test.js` (7 tests); `review.js` part 8 |

The unit tests were written first and seen to fail. The browser parts in `review.js` were written after the fixes and have only been seen to pass.

**Not checked at all:** a real Microsoft sign-in, so that Microsoft really shows its password page was never seen; the test build stands in for Microsoft and records what the app asked it for. A real phone, a glove, a pocket, a real full phone (the browser test makes the punch list refuse to write, and the full walk fills the browser's storage), a phone that is really shut off mid-request, a real camera photo, iPhone Safari, a screen reader, and the office's running system.

---

## 2026-12-25: one app, from the build-out and the reimagined app

Branch `claude/command-app-one`, started from the head of `claude/command-app-buildout`. It fixes the defects of the independent review of the build-out, and brings over from the reimagined app in `next/` the kept voice note, requests with the office's answer, the lead's signature, the office inbox and the owner's brief, rebuilt on this app's rules. What the office's system stores today is in `docs/CONNECTED.md`.

### What was run

| Check | Command | Result |
|---|---|---|
| Types, lint, tests | `npm run check` | clean, 221 tests passed |
| Production build and its checks | `npm run build`, `npm run verify:production`, with made-up settings | passed |
| The build refuses to run without the Azure settings | `npm run build` with one unset | refused, as it should |
| Every screen in a browser | `npm run test:screens` | 20 walks of 17 screens |
| Real requests, against the gateway's field-records code on this machine | `npm run test:live` | 21 passed, 2 of them named "NOT YET" for what the gateway does not do |
| The full browser walk, against the same gateway code | `tests/browser/walk.js` | 6 views, 32 screens each |

The screen walks run at 390, 360 and 320 px wide and at desktop size, in English and Spanish, light and dark, twice each: with the stand-in answering the way the gateway's main code does today (nothing stored, a job switch and every new route missing), and with everything connected. They fail on a page wider than the screen, a touch target under 44 px, an error in the page, a request that leaves the machine, or data shown where the screen should say "not connected".

The gateway code was a copy of its field-records work at `6854fe5` (branch `claude/field-records-ready`, a draft pull request), run with its own stand-ins for the model and Service Fusion, a made-up tenant and made-up workers. It is not the office's running system.

**Not checked at all:** a real Microsoft sign-in, a real phone, a real microphone or camera, gloves, sunlight, a weak signal in a real building, live dictation, reading aloud on a real phone, the Teams and OneNote links. The voice note was recorded in the test browser with a made-up microphone.

### The review's findings

| Finding | Fixed how | Proved by |
|---|---|---|
| 1. No location, no hours | A punch waits at most 20 seconds for a location, then goes marked "no location". It never holds another punch. | `tests/review-fixes.test.js` "review 1" (4 tests); `screens.js`, the phone with location refused; `gateway.live.js`, the punch without a location, kept and named `no_place` |
| 2. More said to be connected than is | `docs/CONNECTED.md`, the corrected table below, the heading of `src/api/contracts.ts`, and "What is connected" in the app, which reads only the office's own answers | `tests/connected.test.js` "review 2" (3 tests); `screens.js`, the walk against the gateway as it is today; `gateway.live.js` "NOT YET" (2 tests) |
| 3. One job switch stops the day | A refused record or a missing route is passed over. Hours go first; photos and voice notes run beside them. A clock-out after a switch the office did not take ends the clock-in the office has. | `tests/review-fixes.test.js` "review 3" (6 tests); `screens.js` "today-switch-has-no-route"; `walk.js`, the refused clock-in with the break behind it |
| 4. Somebody else punched as the worker | The mark goes with the punch, and the worker is asked "Was this you?" at the next sign-in | `tests/review-fixes.test.js` "review 4" (4 tests); `screens.js` "was-this-you"; `walk.js`, the punch added without a signal |
| 5. Anyone can sign as the lead | The log has one signature, the worker's. The lead signs from their own phone with their own sign-in. | `tests/review-fixes.test.js` "review 5" (2 tests); `screens.js` "log-alone" and "sign-logs"; `tests/requests.test.js`, the signature |
| 6. A second phone does not know | The phone asks the office for the worker's clock and shows a clock-in it does not have itself | `tests/review-fixes.test.js` "review 6" (2 tests); `gateway.live.js`, the second phone; `walk.js` "clocked-in-on-another-phone" |
| 7. Chat broke the full walk | The talk scrolls in its own box with the question box under it, and the walk names the question box exactly | `walk.js` passes in all 6 views, with the check that what went wrong is on the screen; `screens.js` "chat-failed" |

---

## 2026-12-25: the app against its vision document

One branch, `claude/command-app-buildout`, brings together pull requests #10, #9 and #1 and the field-records work that was saved to `m5-save-20261222/night/command-app` and never put in a pull request. The vision is the design document in `README.md`.

### What was run

| Check | Command | Result |
|---|---|---|
| Install | `npm ci` | clean |
| Types | `npm run typecheck` | clean |
| Lint | `npm run lint` | clean, no warnings allowed |
| Tests | `npm test` | 173 passed |
| Production build and its checks | `npm run build`, `npm run verify:production`, with made-up settings | passed |
| The build refuses to run without the Azure settings | `npm run build` with one unset | refused, as it should |
| Every screen in a browser | `npm run test:screens` | 12 walks of 11 screens, 139 pictures |

The browser walk uses a made-up worker and `tests/browser/stand-in-gateway.js`, a stand-in with made-up records. It is not the gateway. It shows that the screens work, not that the office's system does.

**Not run here:** `npm run test:live` and `tests/browser/walk.js`. They need the gateway's own code, which is in another repository. They passed on 2026-12-15 (below); the clock, log, files, team and chat code they cover has not been changed since, except that Home and Chat gained parts.

**Not checked at all:** a real Microsoft sign-in, a real phone, live dictation, reading aloud on a real phone, the Teams and OneNote links.

### Every feature the vision gives this app

"Works" means the screen and its rules work. Whether the office's system stores what the screen sends is a separate question, answered route by route in `docs/CONNECTED.md`: the gateway's main code stores no punch and no log, and has no route for a job switch or a photo. They are stored only with the gateway's field-records work, which is not merged. "Not connected" means the screen and its rules are built and tested, the app asks the gateway for the data, the gateway has no such route yet, and the screen says "Not connected yet" and shows nothing in its place.

| Feature in the vision | State | Where |
|---|---|---|
| React, TypeScript, Vite, Microsoft sign-in, installs on a phone | Works | `src/`, `public/` |
| Clock in and out with GPS, breaks, job switches | Works on the phone. **The gateway's main code stores none of it** and has no route for a job switch; stored only with its unmerged field-records work. A punch without a location is sent marked "no location", which the gateway does not take yet. | Today, Clock screen |
| Daily work log in place of the paper form, with photos | Works on the phone, with one signature, the worker's own. **The gateway's main code stores no log and has no route for photos**; stored only with its unmerged field-records work. | Log screen |
| Records kept on the phone first and sent when there is a signal | Works | `src/field/` |
| Today's jobs from the schedule | Works when the gateway lets a worker's sign-in read them. **A secured gateway on its main code refuses**; its unmerged field-records work allows it. | Today |
| Who is on which job | **Not known yet.** The route holds no live data, and a secured gateway refuses a worker's sign-in. | Team screen |
| Files | Works for the gateway's two file roots when the gateway lets a worker's sign-in read them (a secured gateway on its main code refuses). **SharePoint job drawings: missing**, needs a route. | Files screen |
| Ask an electrical question (the Guru) | Works as chat with the office's model. A separate Guru agent is the gateway's to add. | Chat screen |
| Spanish | Works, every screen | `src/i18n/` |
| Voice: speak instead of type | Works in the log, in job notes and now in chat. Browser dictation, so it needs a browser that has it. | `VoiceDictationButton` |
| Text to speech, hands free | **Built now.** Lessons and chat answers can be read aloud with the phone's voices. | `SpeakButton` |
| Knowledge Builder page: daily lesson | **Built now, not connected.** Lesson, question, earlier lessons, "ask Phoenix about this". | Daily lesson screen, `/v1/learn/*` |
| Morning: weather | **Built now, not connected.** | Home, `/v1/weather/today` |
| Morning: goals for the day | **Built now.** The worker's own, kept on the phone. | Home, Where I stand |
| Morning: material to pick up | Missing. Needs the schedule to carry it. | |
| Notes on a job, and notes for the next crew | **Built now**, kept on the phone and copied out. Sending them to the next crew needs a route. | Job notes screen |
| "Where am I at?" at any time | **Built now** from the worker's own records, good news first. | Where I stand screen |
| Review record held by the office, open to the worker | **Built now, not connected.** | Where I stand, `/v1/me/review` |
| Complaint with a solution, sent without a name | **Built now, not connected.** Kept on the phone and copied out until it is. | Idea box, `/v1/improvements` |
| Private journal | **Built now.** Encrypted on the phone with the worker's passcode, never sent. | Journal |
| Billing check: billed against logged | **Built now, not connected.** | Office screen, `/v1/office/billing` |
| Performance dashboards for the office | **Built now, not connected.** Counts only. | Office screen, `/v1/office/performance` |
| Reminders and push notices | Missing. Needs a push service and a decision on which notices. | |
| Weekly self-audit by the system | Missing here. It is the bot's to write; the app has nothing to show until it exists. | |
| Teams bot, phone calls, sessions on the Mac Studio | Not this repository. | |

### Things only Shane can do

1. Read the draft pull request for this branch and decide whether it goes into `main`.
2. Decide whether the gateway gets the seven routes in `src/api/proposed.ts`. Until it does, the screens marked "not connected" stay that way.
3. Decide who may open the Office screen. The app shows it to everyone and leaves the answer to the gateway, which must refuse anyone who is not allowed (the app then says "Your account is not allowed to do this").
4. If a build of this app was ever put on the web with `VITE_FUNCTION_KEY` set, change that Azure Functions key in the Azure Portal. No key value was ever committed to this repository; the app only read one from its build settings and sent it from the browser, where anyone could see it. The code that did so is gone.
5. Decide whether the Azure client id and tenant id, which were written in `src/auth/msalConfig.js` and `src/api/phoenix-api.js` from the first commit (`c5709c0`) until now, need anything done. They are identifiers, not passwords, and they are still in this public repository's history. They are no longer in the code.
6. Check the lesson text before any lesson service is switched on. The three sample lessons from pull request #1 were found wrong in review and are archived, not shown (`archive/knowledge-builder-from-pr1/README.md`).
7. Try it on a real phone with a real sign-in: dictation, reading aloud, the camera, and adding it to the home screen.
8. The deploy steps in `DEPLOY_RUNBOOK.md` (redirect address in Azure, the gateway's allowed origins, the Static Web App, DNS) are unchanged and still Shane's.

---

## 2026-12-15: gateway schemas, clock, log, files, team and chat

Checked against gateway code at `0603252e` (the field records branch, not merged), running on one machine, with its own stand-ins for the model and Service Fusion and a made-up worker.

| Check | Command | Result |
|---|---|---|
| Types | `npm run typecheck` | clean |
| Tests | `npm test` | 134 passed |
| Real requests, open and secured gateway | `npm run test:live` | 16 passed |
| Production build and its checks | `npm run build`, `npm run verify:production` | passed |
| Every screen, English and Spanish, phone, small phone, iPad and desktop | `tests/browser/walk.js` | 6 views, 31 screens each |

That gateway stores punches, job switches, logs and photos. A gateway without the field records branch stores nothing, and the app then shows its records as "Sent, not stored".

Not checked: a real Microsoft sign-in, a real phone, live dictation, and the Teams and OneNote links.

The audit below is from March and describes files that have since moved to `archive/`.

---

## 2026-03-28: protected repo pass
**Wave:** B Protected Repo Pass | **Date:** 2026-03-28 | **Auditor:** Phoenix Echo

---

## File Count
- Total files (excluding node_modules, .git): **51**
- Source files (src/): 35
- Public assets (public/): 5
- Config/root files: 8
- Triage folders (new, empty): 3 MANIFEST.md files

---

## Branch Inventory
| Branch | Location | Notes |
|--------|----------|-------|
| main | local + remote | Active, last commit 2026-03-12 |
| governance-docs | local + remote | Contains PRODUCT_BIBLE.md + BUILD_DOC.md — NOT merged to main |
| remotes/origin/claude/phoenix-parallel-build-8tcBF | remote only | Origin unclear — parallel build attempt |
| remotes/origin/copilot/build-knowledge-builder-feature | remote only | Knowledge Builder feature work |
| remotes/origin/feature/phoenix-apps-hardening-20260322-r2 | remote only | Security hardening branch |

**Shane action required:** Review the 3 unmerged remote branches and the governance-docs branch. Decision needed on each (merge, archive, or abandon). See archive_for_review/MANIFEST.md.

---

## Structure Assessment

### What this app is
Phoenix Command App (PCA) is a Progressive Web App (PWA) built in React with TypeScript migration in progress. It is the structured UI complement to the phoenix-echo-bot Teams Bot — serving technicians and power users with time clock, daily log, file access, and AI chat. It authenticates via Microsoft Azure AD (MSAL) and calls Azure Functions for backend operations. Deploys to Azure Static Web Apps.

### Stack
React 18, Vite 6, MSAL Browser/React, lucide-react. No tests, no linter, no CI configured.

### Entry Point (IMPORTANT — dual-file situation)
The repo is mid-migration from JSX to TSX. This creates an ambiguity:
- `src/main.jsx` imports `App.jsx` (the JSX root)
- `src/main.tsx` imports `App` (resolves to App.tsx)
- Vite resolves `.tsx` before `.jsx` by default, so `main.tsx` + `App.tsx` is the live path
- `main.jsx` and `App.jsx` are currently dead code — but they are NOT yet safe to delete
  because that resolution order must be confirmed against the actual Vite config before removal
- The TSX tree (`App.tsx` → `src/screens/*.tsx` → `src/components/layout/*.tsx` → `src/components/chat/ChatWidget.tsx`) is the canonical production code

### Canonical vs Legacy file pairs
| Canonical (TSX — live) | Legacy (JSX — dead code) |
|------------------------|--------------------------|
| src/main.tsx | src/main.jsx |
| src/App.tsx | src/App.jsx |
| src/theme/tokens.ts + styles.ts | src/theme.js |
| src/screens/DashboardScreen.tsx | src/components/Dashboard.jsx |
| src/screens/DailyLogScreen.tsx | src/components/DailyLog.jsx |
| src/screens/TimeClockScreen.tsx | src/components/TimeClock.jsx |
| src/screens/FilesScreen.tsx | src/components/FilesScreen.jsx |
| src/screens/TeamsScreen.tsx | src/components/TeamsScreen.jsx |
| src/screens/SplashScreen.tsx | src/components/SplashScreen.jsx |
| src/components/chat/ChatWidget.tsx | src/components/ChatWidget.jsx |
| src/components/layout/Header.tsx | src/components/TopMenu.jsx |

### Components built but not yet wired into the main tree
- `src/context/AppContext.tsx` — AppProvider and useApp hook, complete, not yet wrapping the app
- `src/context/TimerContext.tsx` — TimerProvider and useTimer hook, complete, not yet wrapping the app
- `src/components/layout/BottomNav.tsx` — bottom tab nav, complete, self-documented as "available but not wired in by default"
- `src/components/layout/Screen.tsx` — screen wrapper, needs review

These are NOT dead code — they are migration staging work. They should remain in place.

---

## Issues Found

### SECURITY — Flag Only (Wave 2 work)
**[HIGH] Hardcoded Azure identifiers as fallback values**
- File: `src/auth/msalConfig.js` lines 5-6
  - Azure Client ID hardcoded as a fallback string (VITE_AZURE_CLIENT_ID fallback)
  - Azure Tenant ID hardcoded as a fallback string (VITE_AZURE_TENANT_ID fallback)
- File: `src/api/phoenix-api.js` line 14
  - Same Azure Client ID repeated in the API scope fallback construction
- Status: FLAGGED. Not removed. These are Wave 2 security work items.
- Resolution when ready: Remove fallbacks entirely. Add startup error if env vars are missing. Add `.env.example` with keys but no values. Convert `msalConfig.js` to `msalConfig.ts`.

### STRUCTURAL — No Secrets in Repo
- No API keys, no passwords, no Anthropic tokens, no private keys found.
- `VITE_FUNCTION_KEY` defaults to empty string (not a committed secret — safe).
- The Azure Client ID and Tenant ID are GUIDs (non-secret identifiers), not credentials. Still a hygiene issue — see above.

### OPERATIONAL
**[MEDIUM] Dual JSX/TSX entry point coexistence** — documented above. Not a runtime risk (Vite resolves TSX first), but is a maintenance risk. Blocked on Shane GO before any file deletion.

**[MEDIUM] No CLAUDE.md or AGENTS.md** — any agent operating cold in this repo has no governance context. Build Doc calls this out as a success criterion.

**[LOW] No tests, no linter, no TypeScript check** — all three npm scripts (`test`, `lint`, `typecheck`) print skip messages and exit. Build Doc calls all three out as Wave 2 items.

**[LOW] .DS_Store committed** — macOS metadata file `./.DS_Store` is tracked in git. Should be added to `.gitignore` and removed from tracking. Minor.

### NO ISSUES FOUND IN:
- All PWA public assets (manifest.json, sw.js, app-init.js, offline.html)
- staticwebapp.config.json — security headers are complete and correct (HSTS, CSP, X-Frame-Options, etc.)
- vite.config.js — CSP-compatible modulePreload configuration is correct
- package.json — dependencies are appropriate, no suspicious packages
- tsconfig.json — not reviewed in detail but no flags
- CODEOWNERS — present (not read in detail)
- i18n system (LanguageContext.tsx + translations.ts) — present and used in App.jsx tree; connection to App.tsx tree should be verified
- API layer (phoenix-api.js + phoenix-api.d.ts) — well-structured, validation constants in place, GPS fallback handled gracefully
- useAuth hook — correctly wraps MSAL with silent/popup token acquisition fallback
- Design token system (tokens.ts + styles.ts) — well-organized, replaces legacy theme.js

---

## Triage Folder Summary
| Folder | Files Moved | Notes |
|--------|-------------|-------|
| archive_for_delete/ | 0 | Candidates documented in MANIFEST.md — awaiting Shane GO |
| archive_for_review/ | 0 | 6 items flagged for Shane review — all remain in place |
| scheduled_to_relocate/ | 0 | Nothing misplaced — all files belong in this repo |

---

## Production-Ready Assessment

**The TSX codebase is production-structurally sound.** The canonical code path (main.tsx → App.tsx → screens/ → components/) is clean, well-organized, and properly separated by concern. The PWA configuration, security headers, MSAL auth flow, and API layer are all correctly implemented.

**Not production-deployable as-is** due to:
1. Hardcoded Azure identifiers (must be env-var-only before any public deployment)
2. No CI pipeline configured
3. No tests

**Safe to continue development on main.** The legacy JSX files do not interfere with the TSX code path and can be cleaned up in a dedicated cleanup wave once Shane gives the GO.

---

## Recommended Next Actions (priority order)
1. Shane reviews the 4 unmerged branches and gives direction on each
2. Shane gives GO on JSX file deletion (cleanup wave)
3. Wave 2 security: remove hardcoded Azure identifiers from msalConfig.js and phoenix-api.js
4. Add .env.example with required VITE_ variable names (no values)
5. Add CLAUDE.md to repo root
6. Wire AppContext.tsx and TimerContext.tsx into the live App.tsx tree (or confirm they are intentionally deferred)
7. Enable real TypeScript check, ESLint, and at minimum a build smoke test

---

*This document was produced during a Wave B protected repo pass. No files were moved, renamed, or deleted. All findings are observational only.*
