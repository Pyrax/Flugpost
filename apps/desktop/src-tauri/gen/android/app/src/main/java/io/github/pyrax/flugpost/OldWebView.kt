package io.github.pyrax.flugpost

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.WebView
import androidx.appcompat.app.AlertDialog
import androidx.webkit.WebViewCompat

/** The first one with everything that the page needs, see apps/web/src/views/TooOld.tsx. */
private const val OLDEST = 122

/** Others than Google count the versions of their web views in their own way, but all of them name this one. */
fun isTooOld(web: WebView): Boolean {
    val version = Regex("Chrome/(\\d+)").find(web.settings.userAgentString.orEmpty())
    return version != null && version.groupValues[1].toInt() < OLDEST
}

/**
 * Phones without the Play Store may never have updated the part of Android that shows the page. Some of these cannot
 * even read its scripts, so the page cannot say it.
 */
fun askForUpdate(activity: Activity) {
    AlertDialog.Builder(activity)
        .setTitle(R.string.old)
        .setMessage(R.string.old_about)
        .setPositiveButton(R.string.old_store) { _, _ ->
            val name = WebViewCompat.getCurrentWebViewPackage(activity)?.packageName
            try {
                // On its own, because the window below goes away with everything on top of it.
                activity.startActivity(
                    Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$name")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            } catch (_: ActivityNotFoundException) {
                // Without a store, the message has said what to do.
            }
        }
        // The app starts with the new one the next time.
        .setOnDismissListener { activity.finishAndRemoveTask() }
        .show()
}
