# ayush-worksheets

Phone app for Ayush's daily Morning English and Morning Math worksheets. V (his dad) and Ayush describe what they want in plain language; Claude writes and maintains all the code. Explain changes in plain English, short enough to read aloud to a 9-year-old who is interested in how it works.

## How it fits together

- `app/` the installable web app (PWA). Plain HTML, CSS and JavaScript, no build step. Installed on Ayush's stock Android phone from Chrome ("Install app").
- `worker/` a Cloudflare Worker. Serves `app/` and the `/api` routes from one address. Checks answers on the server so answers never reach the phone before he answers.
- `data/` all the real data, one JSON file per day:
  - `data/<subject>/sets/YYYY-MM-DD.json` the set, with answers. The 5 AM tasks still write sets into the old Claude page databases; the "Worksheet app sync" scheduled task (5:13 AM and 9:13 PM ET) copies sets to the repo and copies results both ways. "Worksheet app sync before Sunday email" (Sun 7:41 PM) pushes app results into the databases before the 7:52 PM email.
  - Spelling sets come from the "Spelling daily set" task (4:53 AM). The "Ayush weekly practice PDF" task (Sun 8:21 PM) saves a packet to Google Drive "Ayu Worksheets" and emails V and Kavya.
  - `data/<subject>/results/YYYY-MM-DD.json` written by the Worker when he presses Finish. Same shape the old Claude pages wrote, plus `source: "app"` and `late: true|false`.
  - `data/spelling/sets|results/` spelling sets `{date, unit, words:[{word, sentence, kind}]}` and results (see `worker/src/spelling.js`).
  - `data/spelling/practice/<YYYY-MM-DD-HHMMSS>.json` results of "Review old words" (random review), same shape as spelling results plus `id`, `mode: "random"` and each word's `sentence`, no `late`.
  - `data/spelling/meta/older.json` throwback word bank added by hand (Unit 2 words and kindergarten "said", Jan 2 2027): `{words:[{word, from, addedOn, missed?}]}`. `missed` is a date he got it wrong outside the app. Earlier units' words are added automatically and are not listed here.
  - `data/spelling/meta/srs.json` each word's spaced-repetition step, written each morning by the spelling task with `node scripts/spelling-plan.js --write`. The Worker reads it to pick random review words.
  - `data/<subject>/meta/*.json` difficulty levels (English) and skill tracking (Math), owned by the 5 AM tasks.
  - `data/news/sets/YYYY-MM-DD.json` the Kids Tech Times paper, written by the "Daily Kids Tech Times to Kindle" task (3 AM), which also emails the PDF to the Kindle. Shape and checks in `worker/src/news.js`; the task runs `node tools/check-news.mjs <file>` before committing.
  - `data/news/results/YYYY-MM-DD.json` rewritten by the Worker after each story question is answered: `{date, title, source, total, read, right, stories:[{n, headline, read, given, correct, answeredAt, seconds, late}], updatedAt}`.
  - `data/news/aloud/YYYY-MM-DD.json` Read aloud, from the Android app only: each reading's missed words (pink at the end), fixed words (wrong at first, then read right), what was heard, and words per minute. Shape in `worker/src/news.js`. Written when he finishes, closes the bar, leaves the story or leaves the app. Separate from `results`, so it never marks a story read.
- `app/js/readaloud.js` story words on screen: tap a word to hear it, and Read aloud (words turn yellow). `app/js/matcher.js` decides which words were read (tested in `tests/matcher.test.js`).
- The Android app (`nescionesum/worksheets-android`) shows this site and gives the page `window.Phone`: microphone with Parakeet, and the phone's own voice. Read aloud shows only there. Speak with `speak()`/`say()` in `util.js`, never `speechSynthesis` directly; the app has none.
- Half-finished worksheets live in Workers KV (`PROGRESS`) until Finish.
- The weekly summary email (Sundays 7:52 PM ET) reads the old Claude page databases for English and Math, which the sync keeps current, and reads `data/news/results` and `data/news/aloud` from this repo for reading. It does not include spelling yet.

## Rules agreed with V and Ayush (do not change without asking)

- Week is Monday to Sunday, New York time.
- A day is blue when both worksheets are done, orange when neither is, half blue and half orange when one is.
- Any day in the current week can be done until the Sunday email goes out (7:52 PM ET, `CUTOFF_*` in `worker/src/time.js`). After that the week is closed and is view-only.
- Late days count the same as on-time days.
- Only the first answer to each question counts. No redo after finishing.
- Streak: each fully done day adds one; unfinished days in the open week do not break it yet; once the week closes, any unfinished day breaks it; days with no worksheet are skipped.
- Spelling is a third activity, separate from the streak and day colours. The phone says word, sentence, word; he types it; feedback after each word. A missed word comes back at the end, at most 3 tries in all. Score = first-try correct. Words come from Kavya's list in the Todoist task "Ayush: spelling (Unit N)": that day's new words plus review words.
- Spelling review uses spaced repetition (agreed with V, Dec 31 2026; logic only in `worker/src/srs.js`). Steps with gaps of 1, 3, 7, 14, 30, 60, 120 days, then learned. Right on the first try once the gap is up: next step. Right early: no change. Wrong on the first try: back to the 1-day step (shaky). Gaps are spread about 15% either way, decided by the word so it is the same every run. A daily list has shaky words first (at most 10), then at most 5 spaced words that are due, oldest first; the rest wait. Words from all past units stay in the ladder. A day with nothing due has no spelling list.
- Throwback words (agreed with V, Jan 2 2027): older words he should already know. Everything taught in a unit before the current one (the current unit is the unit of the newest set with new words, or `--unit`), plus the words in `data/spelling/meta/older.json`. Their own ladder: 1 (only after a miss), 14, 30, 60, 120 days, then learned, so a first right answer goes straight to 14 days. Up to 5 go at the end of each day's list, kind `"throwback"`, with a gold "throwback" chip: missed ones first, then due ones, then ones he has not seen yet in bank order. A missed throwback word stays in the throwback slots, not the main shaky list. The current unit keeps the emphasis. When a new unit starts, the previous unit's words become throwback words.
- "Review old words" on the home screen: 10 random words he has practiced before, favouring ones not seen for a while; skips shaky words. Any time, as often as he likes, no effect on the streak. A miss sends the word back to the 1-day step; a right answer never moves it up early.
- Kids Tech Times is a fourth activity, also separate from the streak and day colours. A story's question appears once he has scrolled to the end and the page has been on screen for minSeconds (0.2 s a word, 30 to 90 s); the server also checks the time since he first opened it. Answering marks the story read. Only the first answer counts. Same open-week rule as the worksheets. The Kindle PDF ends with the same questions; Kindle reading is not tracked.
- Read aloud: optional. Yellow is read correctly. Nothing stops him, so he can read long stretches: a word he missed is pale until he finishes the paragraph, then pink, and yellow if he goes back and reads it right (V, Jan 1 2027, replacing the stop-and-retry rule). A dropped "s" is a miss. Names, numbers and rare words are judged loosely (rare: 6 letters or more and not on the everyday list, `worker/src/rare.js`), but a name or rare word must sound roughly right ("Je, je" is not "Jezero"). Sound is never saved. Missed words and words per minute go in the Sunday email; same open-week rule as the worksheets.
- One app for everything: worksheets, spelling and Kids Tech Times all open from the same home screen.
- Android only for now. iPad maybe later (the PWA already works in Safari).

## Commands

- `npm run demo` local copy with sample data at http://localhost:8787 (app key `dev`).
- `npm run dev` same, but against the real `data/` folder.
- `npm test` date, streak, grading and spaced-repetition tests.
- `node scripts/spelling-plan.js [--exclude w1,w2] [--unit "Unit 4"] [--write]` today's due spelling review words and throwback words.
- `npm run deploy` deploy the Worker (needs Cloudflare login; see README).

## Conventions

- Keep the look of the original pages: Bricolage Grotesque headings, Source Sans 3 body, teal accent for English, blue for Math, purple for Math "new ground", slate for Kids Tech Times (Source Serif 4 for story text).
- Grading logic lives only in `worker/src/grade.js`. Keep it identical in behavior to what the 5 AM tasks expect (trap tags, error tags).
- Anything that changes the data shape must also update the scheduled task prompts.
