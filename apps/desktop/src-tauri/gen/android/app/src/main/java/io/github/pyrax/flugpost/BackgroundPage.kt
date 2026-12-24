package io.github.pyrax.flugpost

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Runs the engine once without showing anything. Tauri needs a window, so this is a page of its own and answers it
 * itself. Its other side is apps/web/src/client/background.ts. It lives on the main thread.
 */
@SuppressLint("SetJavaScriptEnabled")
class BackgroundPage(private val context: Context, private val onEnd: () -> Unit) {
    private val main = ContextCompat.getMainExecutor(context)
    private val clock = Handler(Looper.getMainLooper())
    private val storage = Executors.newSingleThreadExecutor()
    private val network = Executors.newFixedThreadPool(8)

    /** A folder may be large or lie in a cloud. One after the other, so that no file is made twice. */
    private val folders = Executors.newSingleThreadExecutor()
    private var page: WebView? = null

    /** What is on its way to other computers. */
    private val underWay = AtomicInteger()
    @Volatile private var isClosing = false

    fun start() {
        val database = context.getDatabasePath("flugpost.db")
        database.parentFile?.mkdirs()
        Engine.open(database.path)
        val made = WebView(context)
        page = made
        made.settings.javaScriptEnabled = true
        made.settings.domStorageEnabled = true
        made.webViewClient = Files()
        made.addJavascriptInterface(Native(), "FlugpostWork")
        made.loadUrl("http://$HOST/background.html")
    }

    /**
     * Ends the round. What is under way still gets its answer, because a message that was sent and not noted would go
     * out twice, but nothing new begins.
     */
    fun close() {
        isClosing = true
        clock.postDelayed(::destroy, 10_000)
        leaveIfDone()
    }

    /** What came with the last answer takes a moment to be stored. */
    private fun leaveIfDone() {
        if (isClosing && underWay.get() == 0) clock.postDelayed(::destroy, 1_000)
    }

    private fun destroy() {
        clock.removeCallbacksAndMessages(null)
        page?.destroy()
        page = null
        storage.shutdown()
        network.shutdown()
        folders.shutdown()
    }

    private fun answer(command: String, args: JSONObject): String = when (command) {
        "db_read" -> Engine.read(args.getJSONArray("queries").toString())
        "db_batch" -> Engine.batch(args.getJSONArray("statements").toString()).let { "null" }
        "load_page" -> quote(Engine.load(args.getJSONObject("request").toString()))
        "mail" -> quote(Engine.mail(args.getJSONObject("wish").toString()))
        "has_address" -> runCatching { InetAddress.getByName(args.getString("host")) }.isSuccess.toString()
        "plugin:phone|read_file" ->
            Folders.read(context, args.getString("folder"), args.getString("path"))?.let(JSONObject::quote) ?: "null"
        "plugin:phone|write_file" ->
            Folders.write(context, args.getString("folder"), args.getString("path"), args.getString("content")).let { "null" }
        "plugin:phone|list_files" -> JSONArray(Folders.list(context, args.getString("folder"))).toString()
        "plugin:phone|note" -> Notes.show(context, args).let { "null" }
        "plugin:phone|push_state" -> Push.address(context)?.toString() ?: "null"
        "plugin:phone|push_off" -> Push.stop(context).let { "null" }
        else -> error("The background has no $command.")
    }

    private fun quote(bytes: ByteArray) = JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP))

    /** The page is our own and has no frames, so nobody else can call this. */
    private inner class Native {
        @JavascriptInterface
        fun run(id: Int, command: String, args: String) {
            val worker = when {
                command in slow -> network
                command.endsWith("_file") || command.endsWith("_files") -> folders
                else -> storage
            }
            val isSlow = worker !== storage
            if (isSlow && isClosing) return
            if (isSlow) underWay.incrementAndGet()
            worker.execute {
                val (isDone, text) = try {
                    true to answer(command, JSONObject(args))
                } catch (error: Throwable) {
                    // Also when a page is too large for the memory of the app.
                    false to JSONObject.quote(error.message ?: error.toString())
                }
                main.execute {
                    page?.evaluateJavascript("answer($id, $isDone, $text)", null)
                    if (isSlow) underWay.decrementAndGet()
                    leaveIfDone()
                }
            }
        }

        @JavascriptInterface
        fun end() = main.execute(onEnd)
    }

    private inner class Files : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val path = request.url.path.orEmpty()
            val file = if (request.url.host == HOST) Engine.asset(path) else null
            val type = types[path.substringAfterLast('.')] ?: "application/octet-stream"
            if (file != null) return WebResourceResponse(type, "utf-8", file.inputStream())
            return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())
        }

        /** Android takes the memory back. Without an answer here, the whole app would end. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            onEnd()
            return true
        }
    }

    private companion object {
        /** The same as in the window, so that both share what they keep. */
        const val HOST = "tauri.localhost"

        val types = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css")

        /** What waits for other computers and must not hold up the database. */
        val slow = setOf("load_page", "mail", "has_address")
    }
}
