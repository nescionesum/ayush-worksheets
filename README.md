# ayush-worksheets

Ayush's Morning English and Morning Math, as an app on his phone.

- Home screen: current and longest streak, this week's seven days, and a history grid. Blue means both worksheets are done, orange means still to do, half and half means one is done.
- Tap a day to open its worksheets. Days in the current week can be finished until Sunday 7:52 PM, when the weekly summary goes out.
- Answers are checked by the server. Only the first answer counts.
- Kids Tech Times: the daily paper that goes to the Kindle is also in the app. Each story ends with one question that shows up after he reads to the end. A read story gets a check mark. Reading counts in the Sunday email but not in the streak.
- Spelling: a daily list of new words plus review words picked by spaced repetition (each word comes back after 1, 3, 7, 14, 30, 60, then 120 days while he keeps getting it right). "Review old words" on the home screen gives 10 random old words any time, just for practice.

See `CLAUDE.md` for how it works inside.

## One-time setup (Dada)

1. **Cloudflare account.** Sign up free at cloudflare.com.
2. **GitHub token.** GitHub > Settings > Developer settings > Fine-grained tokens > Generate. Repository access: only `ayush-worksheets`. Permissions: Contents, read and write. Copy the token.
3. **Deploy** (on a computer with Node installed):
   ```
   cd worker
   npx wrangler login
   npx wrangler kv namespace create PROGRESS     # paste the id into wrangler.toml
   npx wrangler secret put GITHUB_TOKEN          # paste the token from step 2
   npx wrangler secret put APP_KEY               # make up a key for Ayush's phone
   npx wrangler deploy
   ```
   Wrangler prints the app's address, like `https://ayush-worksheets.<name>.workers.dev`.
4. **Phone.** Open that address in Chrome on Ayush's phone, type the app key once, then Chrome menu > Install app.

## Trying it locally

```
npm run demo
```
Open http://localhost:8787 and use the app key `dev`. The demo uses copies of one real worksheet and Ayush's real completion dates.

## Live

https://ayush-worksheets.nescionesum.workers.dev. Every push to `main` redeploys automatically (Cloudflare Workers Builds). Changes under `data/` do not trigger a rebuild.
