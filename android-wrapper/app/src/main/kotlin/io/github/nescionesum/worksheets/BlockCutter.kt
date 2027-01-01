package io.github.nescionesum.worksheets

/**
 * Cuts live sound into blocks at pauses, like ParakeetBoard's phrase dictation.
 * No Android code in here, so it can be tested on a computer.
 *
 * Feed it one frame (512 samples, 32 ms) at a time, with whether it was speech.
 */
class BlockCutter(
    private val pauseFrames: Int = 19,          // 0.6 s of quiet ends a block
    private val shortPauseFrames: Int = 6,      // 0.2 s is enough once a block is long
    private val longBlockFrames: Int = 375,     // 12 s
    private val maxFrames: Int = 780,           // 25 s: cut even without a pause
    private val previewEvery: Int = 25,         // look at unfinished speech every 0.8 s
) {
    private val frames = ArrayList<FloatArray>()
    private var speechRun = 0
    private var quietRun = 0
    private var hasSpeech = false
    private var sincePreview = 0

    sealed class Cut(val samples: FloatArray) {
        class Block(samples: FloatArray) : Cut(samples)     // finished, judge it
        class Preview(samples: FloatArray) : Cut(samples)   // still talking, highlight only
    }

    fun feed(frame: FloatArray, speech: Boolean): Cut? {
        frames += frame
        if (speech) { speechRun++; quietRun = 0 } else { quietRun++; speechRun = 0 }
        if (speechRun > 3) hasSpeech = true
        if (!hasSpeech) {
            // Keep the last 0.5 s so the start of his first word is not lost.
            while (frames.size > KEEP_BEFORE_SPEECH) wipe(frames.removeAt(0))
            return null
        }
        val pauseNeeded = if (frames.size >= longBlockFrames) shortPauseFrames else pauseFrames
        if (quietRun >= pauseNeeded || frames.size >= maxFrames) return Cut.Block(joined()).also { clear() }
        if (++sincePreview >= previewEvery) {
            sincePreview = 0
            return Cut.Preview(joined())
        }
        return null
    }

    /** What is left when he turns listening off, or null if he said nothing. */
    fun finish(): Cut.Block? = (if (hasSpeech) Cut.Block(joined()) else null).also { clear() }

    fun clear() {
        frames.forEach(::wipe)
        frames.clear()
        speechRun = 0; quietRun = 0; sincePreview = 0; hasSpeech = false
    }

    private fun wipe(a: FloatArray) = a.fill(0f)

    private fun joined(): FloatArray {
        val out = FloatArray(frames.sumOf { it.size })
        var at = 0
        for (f in frames) { f.copyInto(out, at); at += f.size }
        return out
    }

    companion object {
        const val FRAME = 512
        private const val KEEP_BEFORE_SPEECH = 16
    }
}
