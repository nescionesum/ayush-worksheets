# worksheets-android

Android wrapper for the ayush-worksheets web app, adding "Read aloud" for Kids Tech Times.
V describes what he wants in plain language; Claude writes and maintains all the code.
Explain changes in plain English. This repo is public: never add worksheets, results, names
beyond what is here, or keys.

## How it fits together

- `app/src/main/assets/matcher.js` decides which words were read. Plain logic, tested with `npm test`.
  Written so it can move to the web app unchanged.
- `app/src/main/assets/ui.js`, `index.html`, `style.css` the reading screen. `story.js` the test story.
- `BlockCutter.kt` cuts sound into blocks at 0.6 s pauses (ParakeetBoard's phrase dictation rules), and
  gives a preview every 0.8 s while he is talking. Previews only move the highlight; only finished
  blocks are judged.
- `Listener.kt` microphone, Silero speech detector, Parakeet. `ParakeetModel.kt` download (from ParakeetBoard).
- `MainActivity.kt` connects the page (`window.Phone.*`) and the phone (`window.fromPhone({type, ...})`).
- `get-deps.sh` fetches the sherpa-onnx AAR and silero_vad.onnx, pinned by SHA-256. Not in git.

## Rules agreed with V

- Words turn yellow as they are read. Stops at a missed word. Skip appears after 3 tries.
- Names and numbers are judged loosely.
- Sound is thrown away. Nothing is recorded.

## Learned from testing (computer voices, real Parakeet v2)

- A right word said all alone is misheard about 44% of the time; with 3 words before it, about 12%.
  So after a miss the screen says to start again a few words back. Accepting looser matches for lone
  words let a third to a half of wrong words through, so that was not done.
- Parakeet sometimes fixes small mistakes itself ("picture" heard as "pictures"). Matching cannot see those.

## Not built yet

Live stories from the web app, tap a word to hear it, phoneme model that underlines doubtful words,
saving missed words / skipped words / words per minute, the Sunday email, native Android speech for the web app.
