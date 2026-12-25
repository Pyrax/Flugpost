package io.github.pyrax.flugpost

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/** Notifications of the system. Alerts and other news can be silenced separately in the settings of Android. */
object Notes {
    private const val ALERTS = "alerts"
    private const val NEWS = "news"
    const val READING = "reading"
    private const val MOST = 15

    fun prepare(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannels(
            listOf(
                NotificationChannel(ALERTS, context.getString(R.string.alerts), NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = context.getString(R.string.alerts_about) },
                NotificationChannel(NEWS, context.getString(R.string.news), NotificationManager.IMPORTANCE_DEFAULT)
                    .apply { description = context.getString(R.string.news_about) },
                NotificationChannel(READING, context.getString(R.string.reading), NotificationManager.IMPORTANCE_LOW),
            ),
        )
    }

    fun mayShow(context: Context): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isAllowed(context))

    /** Since Android 13 the person is asked first. Whoever said yes can still turn notifications off in the settings. */
    fun isAllowed(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun show(context: Context, note: JSONObject, isFromServer: Boolean = false) {
        if (!mayShow(context)) return
        val id = note.getString("id")
        val path = note.optString("path")
        if (isKnown(context, note, isFromServer)) return
        val body = note.optString("body")
        val channel = if (note.optBoolean("alert")) ALERTS else NEWS
        val one = build(context, channel, id, path)
            .setContentTitle(note.getString("title"))
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        // Android bundles several of them. Without this one, a tap on the bundle would only open the app.
        val list = path.split('/').take(2).joinToString("/")
        val bundle = build(context, channel, list, list).setGroupSummary(true)
        try {
            val manager = NotificationManagerCompat.from(context)
            makeRoom(context)
            manager.notify(id, 1, one.build())
            manager.notify(channel, 0, bundle.build())
        } catch (_: SecurityException) {
            // The permission was taken back a moment ago.
        }
    }

    /**
     * The server of this phone may find the same article or summary, see Push.kt. Whoever comes second is silent. The page
     * also asks this before it tells something itself. What it is about comes first, and then other articles of its story.
     */
    @Synchronized
    fun isKnown(context: Context, note: JSONObject, isFromServer: Boolean = false): Boolean {
        val about = note.optJSONArray("about") ?: return false
        val ids = listIn(about)
        val own = ids.firstOrNull() ?: return false
        val kept = context.getSharedPreferences("told", Context.MODE_PRIVATE)
        fun toldBy(name: String) = listIn(JSONArray(kept.getString(name, null) ?: "[]"))
        val byServer = toldBy("server")
        val byPhone = toldBy("phone")
        val name = if (isFromServer) "server" else "phone"
        val known = if (isFromServer) byServer else byPhone
        kept.edit().putString(name, JSONArray((known - own + own).takeLast(200)).toString()).apply()
        // The server tries again when it does not know whether a message arrived.
        return ids.any { it in byServer || (isFromServer && it in byPhone) }
    }

    fun listIn(texts: JSONArray): List<String> = List(texts.length()) { texts.getString(it) }

    /** Android drops new ones when an app has too many, and nobody would hear about the latest alert. */
    private fun makeRoom(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val old = manager.activeNotifications.filter { it.id == 1 }.sortedBy { it.postTime }.dropLast(MOST - 1)
        for (note in old) manager.cancel(note.tag, note.id)
    }

    /** What is read aloud has no tag and stays. */
    fun clear(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        for (note in manager.activeNotifications) if (note.tag != null) manager.cancel(note.tag, note.id)
    }

    private fun build(context: Context, channel: String, id: String, path: String): NotificationCompat.Builder {
        val open = Intent(context, MainActivity::class.java)
            .setAction(id)
            .putExtra(Arrival.PATH, path)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        return NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_note)
            .setColor(context.getColor(R.color.start))
            .setAutoCancel(true)
            .setGroup(channel)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setContentIntent(PendingIntent.getActivity(context, 0, open, flags))
    }
}
