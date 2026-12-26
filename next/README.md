# Phoenix Command, next

A second take on the Command App. It lives entirely in this folder and changes nothing outside it.
Read [DIRECTION.md](DIRECTION.md) first: one page on why the first app was never used and what this one is for.

**Everything you see when you try it is sample data.** There is no live service behind it yet. The screen says so in a striped banner the whole time.

## Try it (two commands)

```
cd next
npm install
npm run demo
```

Then open http://127.0.0.1:4173 in Chrome, ideally with the window narrowed to phone size. Pick a sample person:

| Person | What to try |
|---|---|
| Alex (electrician) | Clock in. Log my day (tap, talk, tap). Photo. I need… Tell the office. Then look at **Sent** and **Me**. |
| Rosa (electrician) | Same, in Spanish. The top-right button switches language on any screen. |
| Sam (lead) | **Sign logs**: sign a daily log from the lead's own phone. |
| Dana (office) | **Inbox**: open a request, answer it, mark it done. |
| Owner | **Brief**: press Listen. Decide with one tap. |

To see it work with no signal: in Chrome's developer tools choose Network → Offline, keep using the app, reload it, then go back online and watch the entries send.

## What it does

- **Installs from the browser** and opens from the copy on the phone, so it starts fast and with no signal.
- **Saves first, sends later.** Every entry is stored on the phone the moment it is made, sent once when signal is back, and shown with its real status: on this phone → sent → seen → being handled → done.
- **Few taps.** Clock in: one tap. Log the day: tap, talk, tap, send. Photo: one tap opens the camera.
- **Voice.** The voice note itself is kept and sent, so it works offline and in any language. Dictation into words is offered where the phone supports it.
- **English and Spanish everywhere**, including sign-in. Buttons a person picks (what material, how urgent) are shown to each reader in their own language.
- **Read aloud** on the main screens, using the voices already on the phone.
- **Owner brief:** what happened today, what is stuck, what needs a decision, in plain sentences made from counted facts, with a Listen button.
- **Nothing hidden.** The **Me** screen shows a person everything recorded about them. Location is one point at clock-in and clock-out, only after they say yes, and they can turn it off.

## What is real and what is a stand-in

| Part | State |
|---|---|
| Phone storage, send-once outbox, offline start, screens, both languages, read-aloud | Real, tested |
| `POST /v1/timeclock` and `POST /v1/dailylog` | The existing app's contract, kept field for field (see [docs/API.md](docs/API.md)). Not tried against the live gateway. |
| Everything else the app asks the server for (today's jobs, requests, files, inbox, brief, "my record") | **Proposed** contract. Served only by the stand-in in `mock-server/`. |
| Microsoft sign-in | Same library and scopes as the existing app, no built-in ids. **Not tried against the real tenant.** |
| People, jobs, entries on screen | **Sample data** from `mock-server/server.mjs`. Invented. |
| Owner brief wording | Made by fixed rules from counts, not by AI. |
| Icons | Placeholder artwork (`scripts/make-icons.mjs`). |

## Tests

```
npm test            # 90 unit tests
npm run demo        # builds; leave it or stop it
npm run e2e         # 25 walk-throughs in Chromium at phone size (needs the build)
npm run screenshots # retakes docs/screenshots/
```

The walk-throughs use the built app under the same security policy as production and cover: starting with no signal; losing signal in the middle of an entry and closing the app; the same entry reaching the server more than once; an expired sign-in; two people on one phone; two tabs; the office and owner flows; location being read once per punch and never otherwise; control sizes at 390 px and 320 px in both languages.

## How it is put together

```
src/core/     plain logic, no screen code, unit tested
  outbox.ts     save first, send once, in order
  api.ts        gateway client (existing + proposed calls)
  auth.ts       Microsoft sign-in or sample people, one interface
  clock.ts      on/off the clock and hours from punches
  logParser.ts  spoken sentences → daily-log rows
  brief.ts      facts → the owner's sentences
  i18n/         English and Spanish
src/app/      wiring: when to send, saved copies of server data, drafts
src/ui/       screens
src/sw.template.js   offline worker (file list filled in at build)
mock-server/  stand-in server with sample data and test switches
tests/        unit and browser tests
```

## A real build

Copy `.env.example` to `.env.local`, set `VITE_AUTH_MODE=msal`, the two sign-in ids and the gateway address, then `npm run build`. The build stops if a sign-in id is missing, if the gateway address is not https, or if any setting name looks like a secret, and it adds the gateway address to the security policy in `dist/staticwebapp.config.json`. Nothing in this folder deploys anything.

## Known limits

- Tested only in desktop Chromium at phone size. **Not yet tried on a real iPhone or Android phone**; microphone, camera and install behaviour differ there, especially on iPhone.
- Dictation (speech to words) usually needs signal and is missing on some phones. The voice note is the dependable path.
- A voice note being recorded when the app is closed is lost (a finished one is not).
- What a person says or types is not translated. Only the picked buttons are.
- No push notifications: the office sees new requests when the inbox is open (it refreshes every 20 seconds).
- Sign-in is kept for the browser session, as in the existing app. After it runs out the app still opens and saves; it asks for sign-in before sending.
