package io.github.nescionesum.worksheets

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * Microphone to text. Sound stays in memory, is turned into text on the phone, and is
 * wiped right after. Nothing is written to storage or sent anywhere.
 *
 * Callbacks arrive on background threads.
 */
class Listener(private val context: Context, private val out: Output) {
    interface Output {
        fun ready()
        /** id counts blocks. Text for a finished block has final = true. */
        fun text(id: Int, text: String, final: Boolean, tookMs: Long, audioMs: Long)
        fun level(value: Float, speech: Boolean)
        fun stopped(error: String?)
    }

    private val decoder = Executors.newSingleThreadExecutor()
    private val waiting = AtomicInteger(0)
    @Volatile private var recognizer: OfflineRecognizer? = null
    private var mic: Thread? = null
    @Volatile private var on = false
    private var blockId = 0 // microphone thread only; threads never overlap (see start)

    val isLoaded get() = recognizer != null
    val isListening get() = on

    fun load(onError: (String) -> Unit) = decoder.execute {
        if (recognizer != null) { out.ready(); return@execute }
        val dir = ParakeetModel.dir(context).absolutePath
        try {
            recognizer = OfflineRecognizer(
                config = OfflineRecognizerConfig(
                    modelConfig = OfflineModelConfig(
                        transducer = OfflineTransducerModelConfig(
                            encoder = "$dir/encoder.int8.onnx",
                            decoder = "$dir/decoder.int8.onnx",
                            joiner = "$dir/joiner.int8.onnx",
                        ),
                        tokens = "$dir/tokens.txt",
                        modelType = "nemo_transducer",
                        numThreads = 4,
                    ),
                    decodingMethod = "greedy_search",
                )
            )
            out.ready()
        } catch (e: Throwable) {
            onError("The speech model did not load: ${e.message}")
        }
    }

    /** Needs microphone permission. */
    fun start() {
        if (on || recognizer == null) return
        on = true
        val previous = mic
        mic = thread(name = "microphone") {
            previous?.join()
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            val error = try { record(); null } catch (e: Exception) { e.message ?: e.javaClass.simpleName }
            on = false
            // After any text still being worked out, so the screen hears about it in order.
            decoder.execute { out.stopped(error) }
        }
    }

    fun stop() { on = false }

    @SuppressLint("MissingPermission") // checked in MainActivity before start()
    private fun record() {
        val minBytes = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val recorder = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minBytes, RATE * 2),
        )
        var vad: Vad? = null
        val cutter = BlockCutter()
        val pcm = ShortArray(BlockCutter.FRAME)
        try {
            check(recorder.state == AudioRecord.STATE_INITIALIZED) { "The microphone is not available" }
            vad = Vad(
                assetManager = context.assets,
                config = VadModelConfig(
                    sileroVadModelConfig = SileroVadModelConfig(model = "silero_vad.onnx", windowSize = BlockCutter.FRAME),
                    sampleRate = RATE, numThreads = 1,
                ),
            )
            recorder.startRecording()
            check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Another app is using the microphone" }
            var tick = 0
            while (on) {
                var n = 0
                while (n < pcm.size) {
                    val r = recorder.read(pcm, n, pcm.size - n, AudioRecord.READ_BLOCKING)
                    check(r > 0) { "The microphone stopped" }
                    n += r
                }
                val frame = FloatArray(pcm.size) { pcm[it] / 32768f }
                val speech = vad.compute(frame) >= 0.5f
                if (++tick % 4 == 0) out.level(frame.maxOf { kotlin.math.abs(it) }, speech)
                when (val cut = cutter.feed(frame, speech)) {
                    is BlockCutter.Cut.Block -> decode(blockId++, cut.samples, true)
                    // Skip previews while the phone is still busy with earlier sound.
                    is BlockCutter.Cut.Preview -> if (waiting.get() == 0) decode(blockId, cut.samples, false) else cut.samples.fill(0f)
                    null -> {}
                }
            }
            cutter.finish()?.let { decode(blockId++, it.samples, true) }
        } finally {
            pcm.fill(0)
            cutter.clear()
            runCatching { recorder.stop() }
            recorder.release()
            vad?.release()
        }
    }

    private fun decode(id: Int, samples: FloatArray, final: Boolean) {
        waiting.incrementAndGet()
        decoder.execute {
            try {
                val rec = recognizer ?: return@execute
                val t0 = System.nanoTime()
                val stream = rec.createStream()
                val text = try {
                    stream.acceptWaveform(samples, RATE)
                    rec.decode(stream)
                    rec.getResult(stream).text.trim()
                } finally {
                    stream.release()
                }
                out.text(id, text, final, (System.nanoTime() - t0) / 1_000_000, samples.size * 1000L / RATE)
            } finally {
                samples.fill(0f)
                waiting.decrementAndGet()
            }
        }
    }

    fun close() {
        stop()
        val last = mic
        thread { last?.join(); decoder.execute { recognizer?.release(); recognizer = null }; decoder.shutdown() }
    }

    private companion object { const val RATE = 16_000 }
}
