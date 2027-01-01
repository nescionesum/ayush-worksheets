package io.github.nescionesum.worksheets

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Shows the page in assets/ and connects it to the microphone and the speech model.
 * The page calls window.Phone.*; the app answers through window.fromPhone({type, ...}).
 */
class MainActivity : Activity(), Listener.Output {
    private lateinit var web: WebView
    private lateinit var listener: Listener
    private val scope = MainScope()
    private var download: Job? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        listener = Listener(applicationContext, this)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            setBackgroundColor(getColor(R.color.paper))
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    assets.shouldInterceptRequest(request.url)
                // Only the built-in page may run here, because it can reach the microphone.
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                    request.url.host != WebViewAssetLoader.DEFAULT_DOMAIN
            }
            addJavascriptInterface(Phone(), "Phone")
        }
        val root = FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.paper))
            addView(web)
            setOnApplyWindowInsetsListener { v, insets ->
                val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                v.setPadding(b.left, b.top, b.right, b.bottom)
                insets
            }
        }
        setContentView(root)
        web.loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/assets/index.html")
    }

    // The microphone never stays on in the background.
    override fun onPause() { listener.stop(); super.onPause() }
    override fun onDestroy() {
        listener.close()
        scope.cancel()
        web.destroy()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        if (code != MIC) return
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) startListening()
        else send("stopped", "error" to "The app needs the microphone. Allow it in the phone's app settings.")
    }

    private fun startListening() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MIC)
            return
        }
        if (!listener.isLoaded) return
        listener.start()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        send("listening")
    }

    private fun loadModel() {
        send("model", "state" to "loading")
        listener.load { send("model", "state" to "failed", "message" to it) }
    }

    private fun startDownload() {
        if (download?.isActive == true) return
        download = scope.launch(Dispatchers.IO) {
            try {
                ParakeetModel.download(applicationContext) { done, checking ->
                    send("model", "state" to if (checking) "checking" else "downloading", "done" to done, "total" to ParakeetModel.totalBytes)
                }
                loadModel()
            } catch (e: CancellationException) {
                send("model", "state" to "missing", "total" to ParakeetModel.totalBytes)
                throw e
            } catch (e: Exception) {
                send("model", "state" to "failed", "message" to (e.message ?: e.javaClass.simpleName))
            }
        }
    }

    /** Called from the page, on a WebView thread. */
    private inner class Phone {
        @JavascriptInterface fun ready() = runOnUiThread {
            when {
                download?.isActive == true -> {}
                ParakeetModel.isInstalled(this@MainActivity) -> loadModel()
                else -> send("model", "state" to "missing", "total" to ParakeetModel.totalBytes)
            }
        }
        @JavascriptInterface fun download() = runOnUiThread { startDownload() }
        @JavascriptInterface fun pauseDownload() = runOnUiThread { download?.cancel() }
        @JavascriptInterface fun listen() = runOnUiThread { startListening() }
        @JavascriptInterface fun stop() = listener.stop()
        @JavascriptInterface fun copy(text: String) = runOnUiThread {
            getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Test notes", text))
        }
    }

    override fun ready() = send("model", "state" to "ready")
    override fun text(id: Int, text: String, final: Boolean, tookMs: Long, audioMs: Long) =
        send("text", "id" to id, "text" to text, "final" to final, "tookMs" to tookMs, "audioMs" to audioMs)
    override fun level(value: Float, speech: Boolean) = send("level", "value" to value.toDouble(), "speech" to speech)
    override fun stopped(error: String?) {
        runOnUiThread { if (!listener.isListening) window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        send("stopped", "error" to error)
    }

    private fun send(type: String, vararg fields: Pair<String, Any?>) {
        val json = JSONObject().put("type", type)
        for ((k, v) in fields) json.put(k, v ?: JSONObject.NULL)
        runOnUiThread { if (!isDestroyed) web.evaluateJavascript("window.fromPhone && window.fromPhone($json)", null) }
    }

    private companion object { const val MIC = 1 }
}
