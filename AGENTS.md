# AGENTS.md — Coding Agent Operating Manual

> Give this file to your coding agent and check that it is using these instructions. Keep the stack, commands, and ground rules current.

## 1. Project Overview
- **What this repo builds:** FlexWeek, a training coach that rewrites a weekly workout plan around real-life constraints (fewer days, other sports, available equipment) and gives a one-line reason for each change.
- **Primary user & core workflow:** See the living PRD in `docs/index.html`.
- **Handoff between agents (Claude Code / Codex):** read the newest entry in `journal/handoff.md` before starting; add a new entry on top before you stop (what's done, decisions, open questions, next step).
- **Tech stack:** Plain HTML + JavaScript, no build step, no AI calls. One outside library: supabase-js 2.119.2, loaded in `docs/app/index.html` from jsDelivr with an integrity hash (to upgrade, change the version and the hash together). **Accounts (Supabase):** people sign in with email and password (`docs/app/account.js`). Supabase "Confirm email" is off since 2026-12-01, so Create account signs people straight in (see rule 9 before adding any paid API); all saved data lives in the `user_data` table (`supabase/schema.sql`, Row Level Security: own rows only) through `docs/app/cloudstore.js`, which gives the stores the same getItem/setItem/removeItem object they used with localStorage. One profile per account; a profile saved in the browser before accounts can be imported once. Connection settings (public URL and publishable key) are in `docs/app/supabase-config.js`. Rules engine in `docs/app/coach.js`; user profile (validation, BMI, on-device storage) in `docs/app/profile.js`; base week (onboarding step 2: days + session type per day, saved per profile, fed to the coach as `basePlan`) in `docs/app/baseweek.js`; this week's dated workouts and swaps (saved per profile) in `docs/app/workoutweek.js`; workout history (per profile: each saved day's sets, reps and weight per exercise, final once saved, plus unsaved drafts) in `docs/app/history.js`. Weights are always saved in lb; a lb/kg switch on the logging screen and in the History popup only changes what people type and see (saved per person as `flexweek:weightUnit:<id>`, defaulting to the profile's units), and saved weights show both units, e.g. "135 lb (61.2 kg)"; UI in `docs/app/index.html` ("Your week" has two modes: Modify Current Week, and Log Today's Exercise with a Save Logged Day button). Exercise catalog (120 curated exercises with physical-equipment lists and a rule-based `alternatives()` lookup) in `docs/app/exercises.js` — generated; the coach picks and swaps its exercises from it. Tests use Node's built-in test runner (Node 18+).
- **External API — wger:** [wger](https://wger.de) is a free exercise database with a public REST API (`https://wger.de/api/v2/`, read-only, no key, allows calls from any web page). When the user opens an exercise's ⓘ info bubble, `docs/app/wger.js` fetches that exercise's English description from `exercise-translation/?exercise=<wgerId>&language=2`, strips the HTML to plain text and caches it in memory for the page session. It also fetches the exercise's pictures from `exerciseimage/?exercise=<wgerId>` (400x400 thumbnails, cached the same way). With two or more pictures, often start and end position, the bubble flips between them every 1.2 s so they read like a GIF. With none, or a failed call, it shows "GIF coming soon". Each catalog entry carries a `wgerId` (number, or `null` for no confident match) from the hand-reviewed `scripts/wger-matches.txt`. With no `wgerId`, an empty wger text or a failed call, the bubble shows the catalog's own instructions. wger text is CC BY-SA, so the bubble credits wger.de; keep that credit. Tests never call wger (they use a fake `fetch`).
- **Analytics:** the PostHog web snippet (public project key) is in the `<head>` of `docs/index.html` and `docs/app/index.html`.

## 2. Commands
- **Install dependencies:** none.
- **Run locally:** `python -m http.server 8765 --bind 127.0.0.1 --directory docs`, then open `http://127.0.0.1:8765/app/` (the Supabase redirect list allows port 8765). All app `.js` files must stay in `docs/app/`. Needs internet: sign-in and saved data come from Supabase. Agents never type passwords that go to Supabase; the user signs in to test accounts themselves. Exercise descriptions come from wger, so they need an internet connection; offline, the info bubble shows the catalog's own instructions and everything else works.
- **Run deterministic tests:** `node --test tests/` (no network needed).
- **Rebuild the exercise catalog:** edit `scripts/catalog-picks.txt` (the picks) or `scripts/wger-matches.txt` (each pick's wger id, or `-`), then `node scripts/build-catalog.js` (reads `data/exercises.json`, the public-domain free-exercise-db; writes `docs/app/exercises.js`). Every pick needs a line in both files or the build stops. Never edit `docs/app/exercises.js` by hand. `node scripts/exercise-db.js` looks things up in the raw db.
- **Check a wger match:** `node scripts/wger-lookup.js find <text>` lists wger exercises by name; `node scripts/wger-lookup.js show <wger id>` prints one description as the app shows it (needs internet).
- **Run model evals:** n/a yet (no model in Build 1).

## Shipping

1. Run `node --test tests/` before every commit.
2. Work on a branch and open a pull request against `main`.
3. Merge once the checks pass. GitHub Pages publishes `main` from `/docs`: the product page, and the old app address `/app/`, which only forwards (`docs/app/move.js`). The app itself is at https://flexweek.pages.dev/ on Cloudflare Pages and does **not** update on merge: from an up-to-date `main`, run `npx wrangler@4 pages deploy docs/app --project-name flexweek --branch main` (the user logs in with `npx wrangler@4 login`).
4. Wait for the GitHub Pages deployment to succeed in GitHub Actions and for Wrangler to report success. Open the live app on a phone and check what changed.
5. Report the live URL and what you verified.

## Ask me first

- Deleting data or changing a database
- Changing keys, secrets, or permissions
- Anything that costs money

## 3. Non-Negotiable Engineering Rules
1. **Plan before coding:** Before touching multiple files, propose a brief plan and wait for approval.
2. **Small batches:** Make small, focused changes that can be reviewed and explained by a human in a single Pull Request.
3. **Explainability:** Avoid unnecessary abstractions or dependencies. Help the human builder understand the main components, what changed, why it matters, what could break, and how it was checked.
4. **Verify changes:** Run relevant checks. For a reproducible logic bug, use a failing test to demonstrate the fix when practical. Record manual checks and known limitations; follow the selected Build 4 evaluation track.
5. **Zero secrets in code:** Never hardcode API keys, tokens, or credentials. Always read from environment variables (`.env`) and update `.env.example` when new variables are needed. *Exception:* public client keys meant for the browser may live in `docs/`: the Supabase publishable key (`sb_publishable_…`, in `docs/app/supabase-config.js`) and the PostHog project key. Supabase secret keys (`sb_secret_…`) and the legacy `service_role` key never go in the repo; `tests/supabase-config.test.js` fails if one appears in `docs/`. Never use or ask for the secret key.
6. **Stop when looping:** If a fix fails twice in a row, stop, summarize what failed, and ask the human before trying a third approach.
7. **Check the assignment before turning features off:** Before disabling analytics, session replay or anything else the course assignment requires, read the current build's requirements and ask the human. *Real mistake (Build 3):* an agent switched off PostHog Session Replay for privacy even though the assignment requires replay on the live site. The fix was to keep it on with all text and inputs masked.
8. **Never put saved or fetched text into HTML unescaped:** Anything read from localStorage or an outside API goes through `esc()` before `innerHTML`, or is shown with `textContent`.
9. **STOP AND FLAG before adding any AI or paid API:** Supabase "Confirm email" was switched off on 2026-12-01 so strangers can sign up (the free built-in email only reaches the Supabase team). Now anyone can make unlimited accounts with any email address. That's harmless while FlexWeek costs nothing per user. If a task would add an AI model call (OpenRouter, Anthropic, OpenAI, and so on) or any other API that charges per call, stop before writing code. Tell the human, in plain words, that signups are open and the key could be abused. Get their decision on all four of these:
   - **The key stays on a server,** never in `docs/` (anything in `docs/` is public).
   - **A hard spending cap on the key.**
   - **A per-account limit on AI calls, enforced on the server.** It keys on the signed-in user ID, not on a header a visitor can fake.
   - **Signup protection:** turn Confirm email back on with a real email sender (custom SMTP, which needs a domain), or add a CAPTCHA.

   This applies even when the human asks for the AI feature directly. Raise it every time; never assume it was handled.
