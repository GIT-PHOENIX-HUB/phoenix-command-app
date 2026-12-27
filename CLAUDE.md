# CLAUDE.md — phoenix-command-app

Phoenix Command is the phone and tablet app for Phoenix Electric's crew,
office and owner: Microsoft sign-in, time clock, daily log with voice notes,
requests with the office's answer, the office inbox, the lead's signature, the
owner's brief, files, team, chat, daily lesson, where I stand, job notes, idea
box, journal and the office's billing check.
React 18, TypeScript, Vite 6. It is hosted on Azure Static Web Apps and talks
to the Phoenix gateway.

## Commands

```bash
npm ci
npm run dev                # needs .env (copy .env.example) and a gateway to talk to
npm run check              # typecheck + lint + tests; must pass before every commit
npm run build              # fails fast when a setting is missing or wrong
npm run verify:production  # checks dist/: security policy, routes, no test data
npm run test:screens       # every screen in a browser, with made-up data
npm run test:whole-day     # one working day without a signal, small phones, both languages, large text
npm run test:day-fixes     # the log's date and job over several days, "Choose a job first.", and when the green line may show
npm run test:double-tap    # two quick taps on every button of Today, Clock and Log: the second one never punches
```

Node 22.18 or newer: the tests import the TypeScript files directly.

## Where things are

- `src/main.tsx` -> `src/App.tsx` -> `src/screens/*`
- `src/api/contracts.ts`: the gateway's field routes, as its unmerged
  field-records work defines them. `src/api/proposed.ts` and
  `src/api/proposed-requests.ts`: routes it does not have yet.
  `docs/CONNECTED.md`: what is stored today, route by route.
- `src/field/`: punches, logs, requests, photos and voice notes, kept on the
  phone first. `outbox.ts` and `sending.ts` decide what goes when.
- `src/me/`, `src/learn/`, `src/office/`: goals, notes, ideas, journal,
  progress, lessons, billing check. No screen code in them.
- `src/field/waiting.ts`: the one line that says what still waits and when the office has it.
- `src/i18n/translations.ts`: every word, in English and Spanish.
- `tests/*.test.js`: `node --test`. `tests/browser/`: the made-up worker, the
  stand-in gateway and the browser walks. `tests/live/`: against the real
  gateway's code.
- `archive/`: files that were replaced. Nothing is deleted; it is moved there
  with a note.

## Rules

- This repository is public. No customer names, addresses, phone numbers,
  prices, host names or keys, in code, tests or documents.
- Settings come from the build's environment only. No identifier or address
  as a fallback in code.
- Never say stored, sent, signed or received unless the gateway's answer said
  so. One record must never stop the records behind it, and hours go first.
  Punches are the one exception: they go strictly in the order they were
  pressed, and nothing is sent past one that may still arrive. One the office
  itself keeps failing on for half an hour is passed, and the office gets a note.
- Never show made-up data as real. A screen shows what the gateway marked
  live, or says it is not connected. Sample data lives under `tests/` only,
  and `npm run verify:production` fails if it reaches a build.
- Do not write electrical code, prices or safety facts into the app. Lessons
  come from the office's service.
- Every word on a screen comes from the translations, in both languages;
  `tests/translations.test.js` enforces it.
- Merging and deploying are Shane's. Do not weaken a build check without his
  decision.
