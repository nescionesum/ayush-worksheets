# worksheets-android

Android app for reading Kids Tech Times stories out loud. The phone listens, turns each
word yellow as it is read, and stops at a word that was missed.

**This is the first test build.** It has one built-in test story and does only the
highlighting. It is not connected to the worksheets yet and saves nothing.

## Privacy

- Speech is turned into text on the phone. Sound is kept in memory only and wiped right after. It is never saved or sent.
- The only internet use is downloading the speech model once (661 MB, from Hugging Face).
- This repo holds code only. No worksheets, results or keys.

## Install

Add this repo's address in Obtainium. Needs a 64-bit ARM phone with Android 11 or newer.
On first open, tap **Download speech model** on Wi-Fi.

## Building

GitHub Actions builds every push. Pushes to `main` become a Release named `v0.1.<run number>`.
Releases are signed with the key in the `KEYSTORE_B64` Actions secret. Every release must use
the same key, or Android refuses the update.

On a computer with Java 17 and the Android SDK: `./get-deps.sh && ./gradlew assembleDebug`

## Uses

[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0), NVIDIA Parakeet TDT 0.6B v2
(CC BY 4.0, converted by csukuangfj), [Silero VAD](https://github.com/snakers4/silero-vad) (MIT).
