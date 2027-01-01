package io.github.nescionesum.worksheets

import android.content.Context
import android.os.StatFs
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Parakeet v2 (English) on the phone: where it is stored and how it is downloaded.
 * Carried over from ParakeetBoard (SherpaModelCatalog and SherpaModelStore): same
 * pinned files, resumable, checked by size and SHA-256.
 */
object ParakeetModel {
    private data class RemoteFile(val name: String, val bytes: Long, val sha256: String)

    private const val BASE = "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/" +
        "resolve/1ab9323565ddb038682214b292f588070a538ce2"

    private val files = listOf(
        RemoteFile("encoder.int8.onnx", 652_184_296, "a32b12d17bbbc309d0686fbbcc2987b5e9b8333a7da83fa6b089f0a2acd651ab"),
        RemoteFile("decoder.int8.onnx", 7_257_753, "b6bb64963457237b900e496ee9994b59294526439fbcc1fecf705b31a15c6b4e"),
        RemoteFile("joiner.int8.onnx", 1_739_080, "7946164367946e7f9f29a122407c3252b680dbae9a51343eb2488d057c3c43d2"),
        RemoteFile("tokens.txt", 9_384, "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d"),
    )
    val totalBytes: Long = files.sumOf { it.bytes }

    fun dir(context: Context) = File(context.filesDir, "sherpa-models/parakeet-v2")

    // Hashes are checked once, at download time.
    private fun missing(context: Context) = files.filter { File(dir(context), it.name).length() != it.bytes }
    fun isInstalled(context: Context) = missing(context).isEmpty()

    /** Blocking; call from a background thread. Cancel the coroutine to pause; the next call resumes. */
    suspend fun download(context: Context, progress: (done: Long, checking: Boolean) -> Unit) {
        val dir = dir(context)
        if (!dir.exists() && !dir.mkdirs()) throw IOException("Could not create the model folder")
        val missing = missing(context)
        var done = totalBytes - missing.sumOf { it.bytes }
        val needed = missing.sumOf { it.bytes - File(dir, it.name + ".part").length() }
        val free = StatFs(dir.absolutePath).availableBytes
        if (free < needed + 100L * 1024 * 1024) {
            throw IOException("Not enough storage: need ${needed / 1_000_000} MB, ${free / 1_000_000} MB free")
        }
        for (remote in missing) {
            val target = File(dir, remote.name)
            val part = File(dir, remote.name + ".part")
            target.delete()
            fetch(remote, part) { progress(done + it, false) }
            progress(done + remote.bytes, true)
            if (part.length() != remote.bytes) throw IOException("${remote.name}: download was cut short, try again")
            if (sha256(part) != remote.sha256) {
                part.delete()
                throw IOException("${remote.name}: file check failed, try again")
            }
            if (!part.renameTo(target)) throw IOException("Could not save ${remote.name}")
            done += remote.bytes
        }
    }

    private suspend fun fetch(remote: RemoteFile, part: File, progress: (Long) -> Unit) {
        if (part.length() > remote.bytes) part.delete()
        var existing = part.length()
        if (existing == remote.bytes) return
        val conn = (URL("$BASE/${remote.name}").openConnection() as HttpURLConnection).apply {
            connectTimeout = 30_000
            readTimeout = 60_000
            setRequestProperty("User-Agent", "WorksheetsApp")
            if (existing > 0) setRequestProperty("Range", "bytes=$existing-")
        }
        try {
            val append = when (val code = conn.responseCode) {
                HttpURLConnection.HTTP_PARTIAL -> true
                HttpURLConnection.HTTP_OK -> { existing = 0; false } // server ignored the resume request
                416 -> { part.delete(); throw IOException("${remote.name}: could not resume, try again") }
                else -> throw IOException("${remote.name}: HTTP $code")
            }
            conn.inputStream.use { input ->
                FileOutputStream(part, append).use { output ->
                    val buf = ByteArray(256 * 1024)
                    var written = existing
                    var reported = written
                    progress(written)
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        written += n
                        if (written - reported >= 4L * 1024 * 1024) { reported = written; progress(written) }
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(1024 * 1024)
            while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
}
