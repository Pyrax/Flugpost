package io.github.pyrax.flugpost

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.documentfile.provider.DocumentFile
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.InputStream
import java.util.concurrent.Executors
import kotlinx.coroutines.launch

/** What Android does for the page, see apps/web/src/client/phone.ts. */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notes")])
class Phone(private val activity: Activity) : Plugin(activity) {
    /** A folder may lie in a cloud, so files never hold up the window. */
    private val files = Executors.newSingleThreadExecutor()
    private val kept = activity.getSharedPreferences("phone", Context.MODE_PRIVATE)
    private var askedAt = 0L

    override fun load(webView: WebView) {
        Notes.prepare(activity)
        Push.renew(activity)
    }

    /** The page hears how far it is through the event "voice", see Voice.kt. */
    @Command
    fun readAloud(invoke: Invoke) {
        val args = invoke.getArgs()
        val parts = args.getJSONArray("parts")
        val next = Reading(
            args.getInt("id"),
            args.getString("title"),
            List(parts.length()) { parts.getString(it) },
            args.getString("lang"),
            args.getDouble("rate").toFloat(),
            args.getInt("at"),
        )
        Voice.read(activity.applicationContext, next)
        invoke.resolve()
    }

    @Command
    fun rest(invoke: Invoke) {
        Voice.rest()
        invoke.resolve()
    }

    @Command
    fun pace(invoke: Invoke) {
        Voice.pace(invoke.getArgs().getDouble("rate").toFloat())
        invoke.resolve()
    }

    /** Zero milliseconds switch the timer off. */
    @Command
    fun sleep(invoke: Invoke) {
        Voice.sleep(invoke.getArgs().getLong("after"))
        invoke.resolve()
    }

    @Command
    fun hush(invoke: Invoke) {
        Voice.stop()
        invoke.resolve()
    }

    /** What the page plays by itself. It hears the buttons of Android through the event "sound". */
    @Command
    fun sound(invoke: Invoke) {
        Sound.show(activity.applicationContext, invoke.getArgs())
        invoke.resolve()
    }

    @Command
    fun note(invoke: Invoke) {
        Notes.show(activity, invoke.getArgs())
        invoke.resolve()
    }

    /** The page tells this itself, unless the server has told it already. */
    @Command
    fun noteTold(invoke: Invoke) = invoke.resolveObject(Notes.isKnown(activity, invoke.getArgs()))

    /** "yes", "ask" while Android would still show its question, and "no" when only its settings help. */
    @Command
    fun mayNote(invoke: Invoke) = invoke.resolveObject(noteState())

    private fun noteState(): String = when {
        Notes.mayShow(activity) -> "yes"
        Notes.isAllowed(activity) || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU -> "no"
        !kept.getBoolean(ASKED, false) -> "ask"
        mayExplain() -> "ask"
        else -> "no"
    }

    @Command
    fun askToNote(invoke: Invoke) {
        if (noteState() != "ask") return mayNote(invoke)
        askedAt = SystemClock.elapsedRealtime()
        requestPermissionForAlias("notes", invoke, "onNotes")
    }

    /**
     * Whoever closes the question with the back button has refused nothing, and Android would show it again. When Android
     * refuses by itself, that takes no time.
     */
    @PermissionCallback
    fun onNotes(invoke: Invoke) {
        val isDecided = Notes.isAllowed(activity) || mayExplain() || SystemClock.elapsedRealtime() - askedAt < 500
        if (isDecided) kept.edit().putBoolean(ASKED, true).apply()
        mayNote(invoke)
    }

    private fun mayExplain() =
        ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.POST_NOTIFICATIONS)

    @Command
    fun noteSettings(invoke: Invoke) {
        activity.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName),
        )
        invoke.resolve()
    }

    /** The answer is the address of this phone at its push service, see Push.kt. */
    @Command
    fun pushOn(invoke: Invoke) {
        Push.start(MainActivity.current?.get() ?: activity, invoke.getArgs().getString("key")) { address, problem ->
            if (address != null) invoke.resolve(address) else invoke.reject(problem)
        }
    }

    @Command
    fun pushState(invoke: Invoke) {
        val address = Push.address(activity)
        // Tauri makes an empty object of null.
        if (address == null) invoke.resolve() else invoke.resolve(address)
    }

    @Command
    fun pushOff(invoke: Invoke) {
        Push.stop(activity)
        invoke.resolve()
    }

    @Command
    fun share(invoke: Invoke) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, invoke.getArgs().getString("text"))
        activity.startActivity(Intent.createChooser(send, null))
        invoke.resolve()
    }

    /** Answers with false when no app on this phone knows such an address. */
    @Command
    fun openLink(invoke: Invoke) {
        val uri = Uri.parse(invoke.getArgs().getString("address"))
        val isOpen = uri.scheme in listOf("http", "https", "mailto", "obsidian") &&
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
                true
            } catch (_: ActivityNotFoundException) {
                false
            }
        invoke.resolveObject(isOpen)
    }

    @Command
    fun pickFolder(invoke: Invoke) = startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "onFolder")

    @ActivityCallback
    fun onFolder(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data ?: return invoke.resolve()
        activity.contentResolver.takePersistableUriPermission(
            uri,
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
        )
        invoke.resolveObject(uri.toString())
    }

    @Command
    fun readFile(invoke: Invoke) = inFolder(invoke) { folder, args -> Folders.read(activity, folder, args.getString("path")) }

    @Command
    fun writeFile(invoke: Invoke) = inFolder(invoke) { folder, args ->
        Folders.write(activity, folder, args.getString("path"), args.getString("content"))
        null
    }

    private fun inFolder(invoke: Invoke, work: (String, JSObject) -> Any?) = later(invoke) {
        val args = invoke.getArgs()
        work(args.getString("folder"), args)
    }

    /** Android knows no type for lists of feeds and for packages, so everything can be chosen. */
    @Command
    fun pickFiles(invoke: Invoke) {
        val open = Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, invoke.getArgs().getBoolean("several"))
        startActivityForResult(invoke, open, "onFiles")
    }

    @ActivityCallback
    fun onFiles(invoke: Invoke, result: ActivityResult) = later(invoke) {
        val several = result.data?.clipData
        val chosen = if (several == null) listOfNotNull(result.data?.data) else List(several.itemCount) { several.getItemAt(it).uri }
        chosen.map { uri ->
            if ((DocumentFile.fromSingleUri(activity, uri)?.length() ?: 0) > MOST_BYTES) error("This file is too large.")
            val text = activity.contentResolver.openInputStream(uri)?.use { textOf(it.readBytes()) }
            mapOf("name" to DocumentFile.fromSingleUri(activity, uri)?.name.orEmpty(), "text" to text.orEmpty())
        }
    }

    /** The file that another app has opened with this one. Nothing is left of it after that, so it is read only once. */
    @Command
    fun takeFile(invoke: Invoke) = later(invoke) {
        val uri = Arrival.file
        Arrival.file = null
        if (uri == null) return@later null
        val bytes = runCatching { activity.contentResolver.openInputStream(uri)?.use(::beginOf) }.getOrNull()
            ?: error("This file could not be opened. Save it on this phone and open it from there.")
        if (bytes.size > MOST_OPML) error("This file is too large for a list of feeds.")
        textOf(bytes)
    }

    /** Not every app says how large its file is, so nothing after the limit is read. */
    private fun beginOf(stream: InputStream): ByteArray {
        val bytes = ByteArray(MOST_OPML + 1)
        var size = 0
        while (size < bytes.size) {
            val count = stream.read(bytes, size, bytes.size - size)
            if (count < 0) break
            size += count
        }
        return bytes.copyOf(size)
    }

    @Command
    fun saveFile(invoke: Invoke) {
        val name = invoke.getArgs().getString("name")
        val create = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            // Without the right type, the second file of that name would end with "(1)" and not with ".json".
            .setType(MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.')) ?: "application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, name)
        startActivityForResult(invoke, create, "onSave")
    }

    @ActivityCallback
    fun onSave(invoke: Invoke, result: ActivityResult) = later(invoke) {
        val text = invoke.getArgs().getString("text")
        val uri = result.data?.data
        if (uri != null) activity.contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray()) }
        null
    }

    @Command
    fun aiLook(invoke: Invoke) = askAi(invoke) { Ai.look(activity.applicationContext) }

    @Command
    fun aiLoad(invoke: Invoke) {
        Ai.load(activity.applicationContext)
        invoke.resolve()
    }

    @Command
    fun aiAsk(invoke: Invoke) {
        val args = invoke.getArgs()
        // Older models take no instructions apart from the question.
        val question = "${args.getString("system")}\n\n<text>\n${args.getString("text")}\n</text>"
        askAi(invoke) { Ai.ask(activity.applicationContext, question, args.getInt("maxTokens")) }
    }

    /** While someone waits for the AI, because it stops when the screen goes dark. */
    @Command
    fun stayAwake(invoke: Invoke) {
        val isOn = invoke.getArgs().getBoolean("on")
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        activity.runOnUiThread {
            // This plugin keeps the first window, but Android may have made another one since then.
            val window = (MainActivity.current?.get() ?: activity).window
            if (isOn) window.addFlags(flag) else window.clearFlags(flag)
        }
        invoke.resolve()
    }

    /**
     * How many milliseconds a message has to stay for this person, and one with a button. It is 0 unless they chose a
     * "Time to take action", which Android has since version 10.
     */
    @Command
    fun patience(invoke: Invoke) {
        val needs = activity.getSystemService(AccessibilityManager::class.java)
        fun least(content: Int) =
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) 0 else needs.getRecommendedTimeoutMillis(0, content)
        val text = AccessibilityManager.FLAG_CONTENT_TEXT or AccessibilityManager.FLAG_CONTENT_ICONS
        invoke.resolveObject(listOf(least(text), least(text or AccessibilityManager.FLAG_CONTENT_CONTROLS)))
    }

    /** The engine waits for every answer, so there always has to be one. */
    private fun askAi(invoke: Invoke, work: suspend () -> Any) {
        Ai.scope.launch {
            try {
                invoke.resolveObject(work())
            } catch (error: Throwable) {
                invoke.reject(error.message ?: "The AI of this phone could not answer.")
            }
        }
    }

    private fun later(invoke: Invoke, work: () -> Any?) = files.execute {
        try {
            when (val found = work()) {
                null -> invoke.resolve()
                else -> invoke.resolveObject(found)
            }
        } catch (error: Throwable) {
            // Also when a file is too large for the memory of the app.
            invoke.reject(error.message ?: "This file cannot be used.")
        }
    }

    private companion object {
        const val ASKED = "asked to notify"
        const val MOST_BYTES = 60_000_000
        const val MOST_OPML = 5_000_000
    }
}
