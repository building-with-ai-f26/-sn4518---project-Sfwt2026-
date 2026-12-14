# Sponsor Memo: FlexWeek

**Due:** Monday, Dec 14, 2026 at 11:59 PM, New York time
**Product:** FlexWeek ([live app](https://flexweek.pages.dev/))
**Builder:** Sebastian Nieto

**Decision: pause.**

FlexWeek works, and it solves a problem I actually have: my training week rarely goes as planned, especially because I go to different gyms, and when I play sports I adjust the rest of my week to avoid strain. I also like trying different exercises to find the ones that are easiest on my joints and still work the muscle well. FlexWeek lets me set my usual week once, swap in an exercise for the same muscle when a day changes, and log my sets, reps and weight next to what I lifted last time. That logging is the core, so it has to be as seamless as possible.

The app is live on Cloudflare Pages, I tested it with five people outside class, and it costs close to nothing to run. I'm pausing rather than continuing because the next steps need time and know-how I don't have right now, not money or better AI. I plan to pick it back up over winter break.

## Why pause and not continue

- **I'm not confident about security yet.** Logins are plain email and password through Supabase. During testing, its confirmation emails hit a rate limit and locked two testers out, so I turned confirmation off, which means anyone can sign up with an email they don't own. I don't know security well enough yet to be sure my users' data and logins are safe. I'm also considering adding "Sign in with Google," which Supabase supports, so people don't need another password just for FlexWeek.
- **I'm not trying to grow it.** I'd be happy if a few friends and I used it instead of paying for gym app subscriptions.
- **Time.** Finals come first this winter.

## Why not kill it

It works, I'd use it, and keeping it live costs about $0. Killing it would save almost nothing.

## Does it need AI?

No. FlexWeek is rules-based: swaps match the same muscle and movement type, and exercise guides come from external sites. If I add AI later, it would be where rules can't cope or for more complex features.

## What it costs

- **Fixed:** $0 today on the free plans of Supabase, Cloudflare Pages and PostHog, with no custom domain.
- **Variable:** close to $0 per user, since there are no model calls.

## What would bring it back

1. Email confirmation back on and a better login.
2. UI improvements, and finishing the exercise library, since some exercises have no GIF on the site the app pulls them from.
3. Connecting my Whoop data. Whoop has a developer guide I want to learn at my own pace, and it would mean updating the PRD and adding a small server piece to keep the secret key out of the browser.

I don't need domain experts or a stakeholder meeting for any of this. Mostly I need time to learn.
