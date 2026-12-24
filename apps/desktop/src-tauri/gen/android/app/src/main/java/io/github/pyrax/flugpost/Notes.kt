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
import org.json.JSONObject

/** Notifications of the system. Alerts and other news can be silenced separately in the settings of Android. */
object Notes {
    private const val ALERTS = "alerts"
    private const val NEWS = "news"

    fun prepare(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannels(
            listOf(
                NotificationChannel(ALERTS, context.getString(R.string.alerts), NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = context.getString(R.string.alerts_about) },
                NotificationChannel(NEWS, context.getString(R.string.news), NotificationManager.IMPORTANCE_DEFAULT)
                    .apply { description = context.getString(R.string.news_about) },
            ),
        )
    }

    fun mayShow(context: Context): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || isAllowed(context))

    /** Since Android 13 the person is asked first. Whoever said yes can still turn notifications off in the settings. */
    fun isAllowed(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun show(context: Context, note: JSONObject) {
        if (!mayShow(context)) return
        val id = note.getString("id")
        val open = Intent(context, MainActivity::class.java)
            .setAction(id)
            .putExtra(Arrival.PATH, note.optString("path"))
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val body = note.optString("body")
        val built = NotificationCompat.Builder(context, if (note.optBoolean("alert")) ALERTS else NEWS)
            .setSmallIcon(R.drawable.ic_note)
            .setColor(context.getColor(R.color.start))
            .setContentTitle(note.getString("title"))
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(
                PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
            )
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, 1, built)
        } catch (_: SecurityException) {
            // The permission was taken back a moment ago.
        }
    }
}
