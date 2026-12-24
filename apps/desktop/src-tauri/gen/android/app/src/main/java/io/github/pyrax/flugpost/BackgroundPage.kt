package io.github.pyrax.flugpost

import android.annotation.SuppressLint
import android.content.Context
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

/**
 * Runs the engine once without showing anything. Tauri needs a window, so this is a page of its own and answers it
 * itself. Its other side is apps/web/src/client/background.ts. It lives on the main thread.
 */
@SuppressLint("SetJavaScriptEnabled")
class BackgroundPage(private val context: Context, private val onEnd: () -> Unit) {
    private val main = ContextCompat.getMainExecutor(context)
    private val storage = Executors.newSingleThreadExecutor()
    private val network = Executors.newFixedThreadPool(8)

    /** A folder may be large or lie in a cloud. One after the other, so that no file is made twice. */
    private val folders = Executors.newSingleThreadExecutor()
    private var page: WebView? = null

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

    fun close() {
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
            worker.execute {
                val (isDone, text) = try {
                    true to answer(command, JSONObject(args))
                } catch (error: Throwable) {
                    // Also when a page is too large for the memory of the app.
                    false to JSONObject.quote(error.message ?: error.toString())
                }
                main.execute { page?.evaluateJavascript("answer($id, $isDone, $text)", null) }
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
