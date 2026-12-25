package io.github.pyrax.flugpost

import android.content.Context
import android.content.Intent
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat

/**
 * What a long press on the icon of the app offers. Android closes an open window for shortcuts that are written down in
 * the manifest, so the app tells it about them instead.
 */
object Shortcuts {
    fun offer(context: Context) {
        val shortcuts = listOf(
            build(context, "#/search", R.string.shortcut_search, R.drawable.shortcut_search),
            build(context, "#/bookmarks", R.string.shortcut_bookmarks, R.drawable.shortcut_bookmark),
            build(context, "#/feeds/add", R.string.shortcut_add, R.drawable.shortcut_add),
        )
        ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts)
    }

    private fun build(context: Context, path: String, name: Int, icon: Int): ShortcutInfoCompat =
        ShortcutInfoCompat.Builder(context, path)
            .setShortLabel(context.getString(name))
            .setIcon(IconCompat.createWithResource(context, icon))
            .setIntent(
                Intent(context, MainActivity::class.java)
                    .setAction(Intent.ACTION_VIEW)
                    .putExtra(Arrival.PATH, path),
            )
            .build()
}
