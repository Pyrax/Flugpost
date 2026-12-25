package io.github.pyrax.flugpost

import android.app.Activity
import android.content.Context
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import app.tauri.plugin.JSObject
import org.json.JSONArray
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage
import org.unifiedpush.android.connector.data.ResolvedDistributor
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

/**
 * What the server of this phone tells it while the app is closed. Nothing here runs before someone turns that on, see
 * docs/self-hosting.md. An app such as ntfy passes the messages on, or Google when there is none. The server encrypts
 * them for this phone.
 */
class Push : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        // Whoever turned it off a moment ago wants no new address.
        if (keyOf(this) == null) return
        val keys = endpoint.pubKeySet ?: return finish(null, SILENT)
        val address = JSObject()
            .put("endpoint", endpoint.url)
            .put("keys", JSObject().put("p256dh", keys.pubKey).put("auth", keys.auth))
            .put("service", serviceOf(this))
        kept(this).edit().putString(ADDRESS, address.toString()).putString(CARRIER, carrierOf(this)).apply()
        finish(address as JSObject, null)
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) = finish(
        null,
        when (reason) {
            FailedReason.NETWORK -> "The push service could not be reached. Try it again later."
            FailedReason.ACTION_REQUIRED -> NONE
            else -> SILENT
        },
    )

    override fun onUnregistered(instance: String) {
        kept(this).edit().remove(ADDRESS).apply()
    }

    override fun onMessage(message: PushMessage, instance: String) {
        // Anyone who knows the address could send something else.
        if (!message.decrypted || keyOf(this) == null) return
        val told = runCatching { JSONObject(message.content.decodeToString()) }.getOrNull() ?: return
        val title = told.word("title") ?: return
        val article = told.word("articleId")
        val summary = told.word("summaryId")
        // The app fetches what it does not have yet, see arrivals.ts.
        val more = "?feed=${Uri.encode(told.word("feedId").orEmpty())}"
        val note = JSONObject()
            .put("id", article ?: summary ?: told.word("id") ?: "news")
            .put("title", title)
            .put("body", told.word("body").orEmpty())
            .put("alert", told.word("kind") == "alert")
            .put("about", JSONArray(listOfNotNull(article, summary)))
            .put(
                "path",
                when {
                    // Emails stay where someone connected the mailbox.
                    article?.startsWith("mail-") == true -> "#/alerts"
                    article != null -> "#/alerts/read/${Uri.encode(article)}$more"
                    summary != null -> "#/summaries/${Uri.encode(summary)}$more"
                    else -> "#/unread$more"
                },
            )
        if (told.word("kind") == "news") kept(this).edit().putLong(HEARD, System.currentTimeMillis()).apply()
        Notes.prepare(this)
        Notes.show(this, note, isFromServer = true)
    }

    companion object {
        private const val KEY = "key"
        private const val ADDRESS = "address"
        private const val CARRIER = "carrier"
        private const val HEARD = "heard"
        private const val NONE = "This phone has no push service. Install one, such as ntfy, and try it again."
        private const val SILENT = "The push service of this phone does not answer. Try it again later."
        private val main = Handler(Looper.getMainLooper())
        private val late = Runnable { finish(null, SILENT) }

        /** Whoever waits for the address of this phone. */
        private var answer: ((JSObject?, String?) -> Unit)? = null

        private fun finish(address: JSObject?, problem: String?) {
            main.removeCallbacks(late)
            val last = answer
            answer = null
            last?.invoke(address, problem)
        }

        private fun kept(context: Context) = context.getSharedPreferences("push", Context.MODE_PRIVATE)
        private fun keyOf(context: Context) = kept(context).getString(KEY, null)

        /** Android calls an empty value "null". */
        private fun JSONObject.word(name: String) = if (isNull(name)) null else optString(name)

        /** Asks for an address to which only the server with this key can send. */
        fun start(activity: Activity, key: String, then: (JSObject?, String?) -> Unit) = main.post {
            finish(null, SILENT)
            answer = then
            kept(activity).edit().clear().putString(KEY, key).apply()
            // With several push services, Android asks which one it should be, and people need a while to read that.
            val mayAsk = UnifiedPush.resolveDefaultDistributor(activity) is ResolvedDistributor.ToSelect
            main.postDelayed(late, (if (mayAsk) 3.minutes else 40.seconds).inWholeMilliseconds)
            UnifiedPush.tryUseCurrentOrDefaultDistributor(activity) { isChosen ->
                val hasOwn = activity.packageName in UnifiedPush.getDistributors(activity)
                when {
                    // The page has given up in the meantime.
                    keyOf(activity) != key -> return@tryUseCurrentOrDefaultDistributor
                    isChosen -> register(activity, key)
                    mayAsk -> finish(null, "No push service was chosen.")
                    hasOwn -> {
                        UnifiedPush.saveDistributor(activity, activity.packageName)
                        register(activity, key)
                    }
                    else -> finish(null, NONE)
                }
            }
        }

        /** The libraries want to be asked at every start of the app. It changes the address only when it has to. */
        fun renew(context: Context) {
            val key = keyOf(context) ?: return
            val isOnline = context.getSystemService(ConnectivityManager::class.java).activeNetwork != null
            if (isOnline && address(context) != null) register(context, key)
        }

        private fun register(context: Context, key: String) = try {
            UnifiedPush.register(context, vapid = key)
        } catch (_: UnifiedPush.VapidNotValidException) {
            finish(null, "The key of this server is not valid.")
        }

        /** Nothing when the app that passed the messages on is gone. Nobody else would tell. */
        fun address(context: Context): JSObject? {
            val address = kept(context).getString(ADDRESS, null) ?: return null
            val carrier = kept(context).getString(CARRIER, null) ?: return null
            if (runCatching { context.packageManager.getApplicationInfo(carrier, 0) }.isFailure) return null
            return JSObject(address).also { it.put("heardAt", kept(context).getLong(HEARD, 0)) }
        }

        fun stop(context: Context) {
            kept(context).edit().clear().apply()
            UnifiedPush.unregister(context)
        }

        private fun carrierOf(context: Context): String =
            UnifiedPush.getAckDistributor(context) ?: UnifiedPush.getSavedDistributor(context) ?: context.packageName

        private fun serviceOf(context: Context): String {
            val name = carrierOf(context)
            if (name == context.packageName) return "Google"
            val apps = context.packageManager
            return runCatching { apps.getApplicationLabel(apps.getApplicationInfo(name, 0)).toString() }.getOrDefault(name)
        }
    }
}
