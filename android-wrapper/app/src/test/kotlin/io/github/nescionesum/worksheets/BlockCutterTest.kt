package io.github.nescionesum.worksheets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BlockCutterTest {
    private fun run(c: BlockCutter, frames: Int, speech: Boolean) =
        (1..frames).mapNotNull { c.feed(FloatArray(BlockCutter.FRAME) { 1f }, speech) }
    private fun blocks(cuts: List<BlockCutter.Cut>) = cuts.filterIsInstance<BlockCutter.Cut.Block>()

    @Test fun silenceMakesNoBlocks() {
        val c = BlockCutter()
        assertTrue(run(c, 1000, false).isEmpty())
        assertNull(c.finish())
    }
    @Test fun aPauseEndsABlock() {
        val c = BlockCutter()
        run(c, 100, false)
        assertTrue(blocks(run(c, 60, true)).isEmpty())
        assertTrue(blocks(run(c, 18, false)).isEmpty())
        val cut = blocks(run(c, 1, false)).single()
        assertEquals("sound before and after speech is kept", true, cut.samples.size in 90 * 512..96 * 512)
        assertTrue("sound is handed over before the buffer is wiped", cut.samples.all { it == 1f })
    }
    @Test fun aShortNoiseIsNotSpeech() {
        val c = BlockCutter()
        run(c, 3, true)
        assertTrue(run(c, 100, false).isEmpty())
    }
    @Test fun longBlocksCutAtAShorterPause() {
        val c = BlockCutter()
        run(c, 380, true)
        assertEquals(1, blocks(run(c, 6, false)).size)
    }
    @Test fun neverLongerThan25Seconds() {
        assertEquals(1, blocks(run(BlockCutter(), 790, true)).size)
    }
    @Test fun previewsWhileTalking() {
        assertTrue(run(BlockCutter(), 120, true).count { it is BlockCutter.Cut.Preview } in 4..5)
    }
    @Test fun turningOffKeepsTheLastWords() {
        val c = BlockCutter()
        run(c, 30, true)
        assertEquals(30 * 512, c.finish()!!.samples.size)
        assertNull(c.finish())
    }
}
