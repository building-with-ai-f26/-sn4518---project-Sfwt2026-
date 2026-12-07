# Security audit

## My kind of app (today)

**Database with sign-in, no AI** (since November 28, 2026). FlexWeek is still a static app (on Cloudflare Pages at https://flexweek.pages.dev/ since December 7, 2026; before that on GitHub Pages), but people now sign in with email and password through Supabase Auth, and their data is saved in a Supabase table. The section "Accounts (Supabase)" below covers this setup. The "Build 3 audit" section after it is the record from before accounts.

## Accounts (Supabase)

**How it works.** The browser talks to Supabase directly with supabase-js. There is no server of my own.
- **Keys:** the code carries only the project URL and the publishable key (`docs/app/supabase-config.js`), which are public by design. The secret key is never used, never stored in the repo, and agents are told never to ask for it. `tests/supabase-config.test.js` fails if `sb_secret_` or `service_role` ever appears in `docs/`.
- **Table:** one table, `user_data` (`supabase/schema.sql`), one row per saved item (`user_id`, `key`, `value`).
- **Row Level Security:** on, with one policy each for read, insert, update and delete, all limited to `user_id = auth.uid()`. Signed-out visitors (`anon`) have no access at all. A signed-in person can reach only their own rows, even if they call the API by hand with their own token. Deleting an account deletes its rows (`on delete cascade`).
- **Sign-in:** email and password, minimum 6 characters (Supabase's default). "Confirm email" is **off** (since December 1, 2026): Create account signs the person straight in, and no email is sent. It was on from November 29 to December 1 and blocked real testers. Supabase's built-in email service sends only a couple of emails an hour, so during Build 4 testing on Nov 29–30 one tester hit that limit ("Too many tries") and never got in. Two others got in only after a confusing minute or two, because sign-in was refused until they clicked the emailed link. The Supabase Auth logs show all of this. Turning it off fixed sign-up with no code change; a phone test on the live site on December 1 confirmed it.
- **Error messages:** Supabase errors are mapped to plain messages; the raw server text is never shown.
- **Library:** supabase-js 2.119.2 is loaded from jsDelivr, pinned to that version, with a Subresource Integrity hash. A changed file would be blocked by the browser instead of running.

**Isolation check (account A vs account B).** Done by hand on November 29, 2026, on the live site in an incognito window (no saved browser data). I created test account B: it started at an empty profile form, with none of account A's profile, week or logged sets. I filled in a profile for B and signed out, then signed in as A: A's profile and logged set were still there, and nothing from B appeared. This check is the proof against the real database; the automated tests use a fake Supabase.

**Known risks, accepted for now.**
- **Sign-in token in browser storage.** supabase-js keeps the session token in localStorage. Until December 7, 2026 the app was on `building-with-ai-f26.github.io`, where every class site shares that storage, so a script on another class site could have read the token and acted as that user. **Fixed in Build 5:** the app moved to `flexweek.pages.dev`, which no other class site shares. The old address now forwards and removes its leftover token (`docs/app/move.js`, `tests/move.test.js`). **What is left:** a browser that never visits the old address again keeps its old token there, and removing it does not cancel it at Supabase. A script running on FlexWeek itself could still read the current token.
- **Open sign-ups.** With Confirm email off, anyone can create accounts with any address, including addresses they don't own, and can make many of them. Each account still reaches only its own rows (Row Level Security), and an account costs nothing to run, so the worst case today is junk accounts and rows in the free tier. **This changes the moment FlexWeek calls an AI model or any other API that charges per call:** fake accounts could then spend my money. Before that happens (AGENTS.md rule 9), the key must sit on a server and never in `docs/`, carry a hard spending cap, and have a per-account limit enforced on the server. Sign-ups need protection too: Confirm email back on with my own email provider (custom SMTP, which needs a domain), or a CAPTCHA.
- **The CDN is a dependency.** If jsDelivr is down or blocked, the app can't load supabase-js and nobody can sign in. The integrity hash protects against tampering, not outages.
- **A last change can be lost.** Changes are sent to Supabase in the background, and again when the tab is hidden, closed or comes back online. If the tab closes in the middle of a send, or the device is offline when it closes, the last change may not arrive. Sign out waits for every change to be sent and refuses to sign out if it can't.
- **Test accounts in the real project.** The two test accounts live in the same Supabase project as real users. They hold only test data and can be deleted from the dashboard.

## Build 3 audit (November 23, 2026, before accounts)

Everything from here down describes FlexWeek as it was at Build 3, before sign-in existed. It's kept as a record; the sections above describe the app today.

**My kind of app then: static app, no database, no AI.** FlexWeek was a static HTML, CSS and JavaScript app served by GitHub Pages at https://building-with-ai-f26.github.io/-sn4518---project-Sfwt2026-/app/. Profiles, base weeks, workouts and history were stored in the browser's localStorage on each device. There was no server, shared database, sign-in, file storage or AI endpoint, so database row-level security, backups, expiring file links, rate limits and AI spending caps didn't apply to that build. Per the assignment, the secret-key search was the access-control test.

### What I checked

1. **Secret keys (the required test).** I searched the repo (`git grep`) and every file the live site serves (the product page, `app/index.html` and the seven app scripts) for `sb_secret_`, `service_role`, `sk-or-`, `sk-ant-`, `sk-proj-` and `sk_live_`. I also ran a regex search in Chrome DevTools (Ctrl+Shift+F) across everything the live page loads.
   - **Result:** no matches on the live site. In the repo the only match is the placeholder `sk-or-v1-replace-with-your-key` in `.env.example`, not a real key. The only key the site carries is the PostHog `phc_` project key, which is public by design.
   - Screenshot: [`docs/build3-key-search-clean.png`](docs/build3-key-search-clean.png)
2. **Analytics privacy.** I ran a session with a fake user on the deployed app on a phone. In PostHog the replay recorded, and every label, input and button showed as masked `***`. Screenshot: [`docs/build3-posthog-replay-masked.png`](docs/build3-posthog-replay-masked.png)
3. **Dependencies.** The app has no npm or pip packages, so `npm audit` and `pip-audit` have nothing to scan. The only third-party code is the PostHog browser snippet (loaded from PostHog's servers) and data fetched from the public wger API.
4. **Agent security review.** Claude Code read the app code looking for ways to break it: HTML/script injection from profile names, saved workouts and wger text, corrupted saved data, and secrets.
5. **Agent guardrails.** `AGENTS.md` has a Shipping section and an "Ask me first" list covering deleting data, keys/secrets/permissions and anything that costs money.

### What I found

- **Session Replay was off.** Codex had disabled it for privacy, but the assignment requires replay on the live site. With it on and unmasked, recordings would capture profile details and workout numbers.
- **HTML injection from saved workout data.** The week view inserted saved exercise names, session labels, change reasons and notes into the page as raw HTML. Normally these come from the app's own catalog, but anything that can write this device's FlexWeek storage (see the next point) could plant a script that runs inside FlexWeek.
- **Shared origin on GitHub Pages.** Every project published under `building-with-ai-f26.github.io` shares one browser origin, so other class sites opened in the same browser can read and change FlexWeek's localStorage (profiles, base weeks, workout history).
- **Already safe:** profile nicknames, form errors and the history popup were already escaped. wger descriptions are stripped of HTML and shown with `textContent`. Corrupted or hand-edited saved data is validated and falls back safely (covered by existing tests).

### What I fixed

- **Replay:** PostHog Session Replay is on, as the assignment requires, but it masks every input and all page text (`maskAllInputs: true`, `maskTextSelector: '*'`). Recordings show layout and taps but not profile details or workout numbers. Autocapture is off; pageviews are on. Shipped in PR #7; verified live with the screenshot above.
  - **Changed November 29, 2026 (Build 4 user testing):** masking all page text made replays unreadable: you could see taps but not which button or message. Now every input is still masked, and so is every place that shows a person's own data as text: the nickname/goal/BMI line, the BMI box, the profile picker, the workout history list and popup, and logged sets, reps and weights (`REPLAY_MASK` in `docs/app/index.html`). The app's own labels, buttons, coach explanations and error messages are readable. `tests/replay-privacy.test.js` fails if any of those is unmasked or renamed out from under the mask.
- **Injection:** the week view now escapes every saved value before showing it. A new test (`tests/modes.test.js`, "saved workout text from storage is shown as text, never run as HTML") plants `<img src=x onerror=alert(1)>` in saved data and checks that it appears as plain text. It failed before the fix and passes after. 118 tests pass.
- **Guardrail:** added an `AGENTS.md` rule based on the replay mistake: agents must check the assignment requirements before switching off analytics, replay or other required features.

### What is left (updated since)

- **Shared origin:** closed on December 7, 2026 by moving the app to its own address. See "Known risks" under Accounts above.
- **People sharing a device:** fixed by accounts. Each person signs in and sees only their own data. Profiles saved in the browser before accounts are still there and can be imported into a new account once.
- **No Content Security Policy:** the app uses inline scripts and PostHog's loader, so a strict CSP would need restructuring. Escaping covers the injection risk found above.
- **Classmate phone walkthrough:** scheduled for the pod session on Nov 24. Results will be recorded in the Build 3 log.
