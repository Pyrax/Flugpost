package io.github.pyrax.flugpost

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.tasm.behavior.LynxContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * What the page asks of the phone. Texts in JSON go in, and `{"ok": …}` or `{"error": "…"}` comes back,
 * so both sides agree on numbers and missing values.
 */
class NativeModule(context: Context) : LynxModule(context) {
    private val lynx get() = mContext as LynxContext
    private val app get() = lynx.context.applicationContext

    private fun answer(callback: Callback, on: ExecutorService = work, run: () -> Any?) = on.execute {
        val result = JSONObject()
        try {
            result.put("ok", run() ?: JSONObject.NULL)
        } catch (error: Throwable) {
            result.put("error", error.message ?: error.javaClass.simpleName)
        }
        callback.invoke(result.toString())
    }

    private fun reply(callback: Callback, value: Any?) =
        callback.invoke(JSONObject().put("ok", value ?: JSONObject.NULL).toString())

    @LynxMethod
    fun all(sql: String, params: String, callback: Callback) =
        answer(callback, Database.thread) { Database.all(app, sql, JSONArray(params)) }

    @LynxMethod
    fun batch(statements: String, callback: Callback) =
        answer(callback, Database.thread) { Database.batch(app, JSONArray(statements)); null }

    @LynxMethod
    fun fetch(options: String, callback: Callback) = answer(callback) { Network.fetch(JSONObject(options)) }

    /** The parts arrive as events named "stream". The callback gets the status before the first of them. */
    @LynxMethod
    fun stream(id: Double, options: String, callback: Callback) = work.execute {
        var hasStarted = false
        fun part(text: String?, error: String? = null) =
            lynx.sendGlobalEvent("stream", JavaOnlyArray.of(id, text, error))
        try {
            Network.stream(
                id,
                JSONObject(options),
                onStart = {
                    hasStarted = true
                    reply(callback, it)
                },
                onPart = { part(it) },
            )
            part(null)
        } catch (error: Exception) {
            val message = error.message ?: "The connection was lost."
            if (hasStarted) part(null, message) else callback.invoke(JSONObject().put("error", message).toString())
        }
    }

    @LynxMethod
    fun cancel(id: Double) = work.execute { Network.cancel(id) }

    @LynxMethod
    fun readFile(folder: String, path: String, callback: Callback) =
        answer(callback, files) { Folders.read(app, folder, path) }

    @LynxMethod
    fun writeFile(folder: String, path: String, content: String, callback: Callback) =
        answer(callback, files) { Folders.write(app, folder, path, content); null }

    @LynxMethod
    fun listFiles(folder: String, callback: Callback) = answer(callback, files) { Folders.list(app, folder) }

    @LynxMethod
    fun pickFolder(callback: Callback) {
        MainActivity.get()?.pickFolder { reply(callback, it) } ?: reply(callback, null)
    }

    @LynxMethod
    fun pickText(callback: Callback) {
        MainActivity.get()?.pickText { reply(callback, it) } ?: reply(callback, null)
    }

    @LynxMethod
    fun saveText(name: String, text: String) {
        MainActivity.get()?.saveText(name, text)
    }

    @LynxMethod
    fun allowNotes(callback: Callback) {
        MainActivity.get()?.allowNotes { reply(callback, it) } ?: reply(callback, false)
    }

    @LynxMethod
    fun notify(note: String) = Notes.show(app, JSONObject(note))

    @LynxMethod
    fun openLink(address: String) {
        MainActivity.get()?.openLink(address)
    }

    @LynxMethod
    fun share(text: String) {
        MainActivity.get()?.share(text)
    }

    @LynxMethod
    fun copy(text: String) {
        val clipboard = app.getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("Flugpost", text))
    }

    @LynxMethod
    fun play(sound: String) = Sounds.play(sound)

    @LynxMethod
    fun say(text: String, lang: String, rate: Double, callback: Callback) {
        Voice.say(app, text, lang, rate.toFloat()) { reply(callback, it) }
    }

    @LynxMethod
    fun hush() {
        Voice.stop(app)
    }

    @LynxMethod
    fun leave() {
        MainActivity.get()?.leave()
    }

    @LynxMethod
    fun ready() {
        MainActivity.get()?.ready()
    }

    @LynxMethod
    fun bars(isDarkAbove: Boolean, isDarkBelow: Boolean, ground: String) {
        MainActivity.get()?.bars(isDarkAbove, isDarkBelow, ground)
    }

    /** Values that must be there before the first screen, such as the theme. */
    @LynxMethod
    fun remember(key: String, value: String) {
        app.getSharedPreferences(Page.KEPT, Context.MODE_PRIVATE).edit().putString(key, value).apply()
    }

    @LynxMethod
    fun keepFront(front: String, photos: String) = files.execute {
        // Without it, the next start only takes longer.
        runCatching { Front.keep(app, front, JSONArray(photos)) }
    }

    /** The background work is finished. */
    @LynxMethod
    fun finished() = RefreshWorker.finish()

    private companion object {
        val work: ExecutorService = Executors.newCachedThreadPool()
        val files: ExecutorService = Executors.newSingleThreadExecutor()
    }
}
