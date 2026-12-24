package io.github.pyrax.flugpost

import android.content.Intent

/** Where someone wants to go who opened the app from a notification, a link or another app. */
object Arrival {
    const val PATH = "path"
    private val ADDRESS = Regex("https?://\\S+")
    private val END = charArrayOf('.', ',', ';', '"', '\'', '>')

    /** A place in the app, "add:" and the address of a website, or "flugpost://connect" with a server. */
    fun of(intent: Intent): String {
        // The list of open apps sends the last intent once more.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return ""
        intent.getStringExtra(PATH)?.let { return it }
        val site = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let { ADDRESS.find(it)?.value?.trimEnd(*END) }
            Intent.ACTION_VIEW ->
                if (intent.data?.scheme == "flugpost") return intent.dataString.orEmpty() else intent.dataString
            else -> null
        }
        return site?.let { "add:$it" }.orEmpty()
    }
}
