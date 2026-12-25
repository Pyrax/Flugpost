package io.github.pyrax.flugpost

import android.content.Intent
import android.net.Uri

/** Where someone wants to go who opened the app from a notification, a link or another app. */
object Arrival {
    const val PATH = "path"
    private val ADDRESS = Regex("https?://\\S+", RegexOption.IGNORE_CASE)
    private val END = charArrayOf('.', ',', ';', ':', '!', '?', '"', '\'', '”', '“', '»', '>', ']')

    /** What another app opened with this one, until the page takes it, see Phone.kt. */
    @Volatile var file: Uri? = null

    /** Without the end of the sentence. A bracket belongs to the address only when it begins in there too. */
    private fun addressIn(text: CharSequence): String? {
        var address = ADDRESS.find(text)?.value?.trimEnd(*END) ?: return null
        while (address.endsWith(')') && address.count { it == ')' } > address.count { it == '(' })
            address = address.dropLast(1).trimEnd(*END)
        return address
    }

    /** A place in the app, "add:" and the address of a website, "file:", or "flugpost://connect" with a server. */
    fun of(intent: Intent): String {
        // The list of open apps sends the last intent once more.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return ""
        intent.getStringExtra(PATH)?.let { return it }
        val site = when (intent.action) {
            // Some apps share styled text, and people also write "example.com".
            Intent.ACTION_SEND -> intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.trim()?.let {
                addressIn(it) ?: it.take(200).toString()
            }
            Intent.ACTION_VIEW -> when (intent.data?.scheme) {
                "flugpost" -> return intent.dataString.orEmpty()
                "content" -> {
                    file = intent.data
                    return "file:"
                }
                else -> intent.dataString
            }
            else -> null
        }
        return if (site.isNullOrEmpty()) "" else "add:$site"
    }
}
