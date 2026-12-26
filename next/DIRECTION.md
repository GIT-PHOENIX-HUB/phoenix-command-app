# Phoenix Command, next — direction

One page. Written before any code in `next/`.

## Why the first app has never been used

**What the repo shows (evidence)**

- **It was never put anywhere a person could open it.** There is no deploy pipeline, `BUILD_DOC.md` still asks Shane for the deployment address, and it lists the backend's state as "Unknown". A production build refuses to run without a gateway address nobody has recorded.
- **It could not install or work offline.** Pull request #9 found the app shipped no icon files, so the offline worker failed to install at all. On a jobsite with poor signal the app is a blank page.
- **The home screen is always empty.** `src/App.tsx` holds today's hours, this week's hours, jobs and files in memory and nothing ever fills them. Every person, every day, sees "No active jobs" and 0 hours.
- **It forgets.** Clock state lives only in memory. Close the app or refresh it and it no longer knows you are clocked in.
- **Any failure loses the work.** A failed clock-in or log shows an error box and the entry is gone. Nothing is saved to send later.
- **The daily log is the paper form shrunk onto a phone:** a five-column grid in 12-pixel type, and it will not send until the technician *and* the lead have both ticked a box on the same phone.
- **Spanish stops at the door.** The sign-in screen and the Files and Teams screens are English only. The Teams buttons do nothing.
- **You sign in again every time.** Sign-in is kept only for the browser session.
- **The plan itself said technicians don't need it.** The vision document makes the Teams bot the technician's main tool and calls this app "optional", eleventh of twelve priorities.

**What I am guessing**

- Nobody was ever handed a link, so there was never a first day.
- Had they been, the first visit would have shown an empty screen that did less than a text message, and nobody would have come back.
- The app was designed from the form and the dashboard outward, not from a person with one free hand.

## A real day

**Electrician** — gloves on, one hand on a ladder, one bar of signal in a basement, maybe reads Spanish first. Opens the app to: see where they are going, start and stop the clock, say what got done, show a problem with a photo, and ask for wire or a second pair of hands. Each of those must be one or two taps and then talking.

**Office** — on the phone all day. Opens the app to see, in one list, what the field needs right now, sorted by how urgent it is, and to answer with one tap so nobody has to call back to ask "did you get my message?"

**Owner** — would rather listen than read. Opens the app, presses one button, and hears in half a minute: what happened today, what is stuck, and what needs a decision. Then decides with one tap.

## The few things it must do better than a call or a text

1. **Work with no signal, and prove it.** Every entry is saved on the phone the moment it is made and sent once when signal returns. The person can always see what is still on the phone and what has arrived.
2. **Close the loop.** A text gets no receipt. Here every request shows *saved → sent → seen → being handled → done*, with the office's answer.
3. **Talk, don't type.** One tap and speak. The voice itself is kept, so it works in any language and with no signal; words on screen are a bonus when the phone can make them.
4. **Speak both languages without a translator.** Everything picked from a button (what kind of material, how urgent, what kind of problem) is shown to each reader in their own language.
5. **Tell the owner the day in a few sentences, out loud.**
6. **Hide nothing from the crew.** One screen shows a person everything recorded about them, including any location saved with a clock punch.

## Left out on purpose

- **The chat window, Knowledge Builder, Files and Teams screens.** Good ideas, but none of them is a reason to open the app at 7 a.m. They can come back once people use it daily.
- **Continuous location, scores, rankings, productivity timers.** Location is one point at clock-in and clock-out, only if the person agrees, and they can see it.
- **The lead's signature on the technician's phone.** The lead signs from their own screen later.
- **Typing as the main way in.** Every text box is a fallback for a button or a voice.
- **Prices, billing, customer records.** Not needed to run the day, and not safe in a public repo.
- **Push notifications and automatic translation of free speech.** Both need a live service and a decision from Shane. The places they plug in are marked.
- **Editing a past clock punch.** A mistake is fixed by telling the office, so the record stays honest.
