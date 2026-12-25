package io.github.pyrax.flugpost

import java.nio.charset.Charset

private val DECLARED = Regex("""^\s*<\?xml[^>]*encoding=["']([\w-]+)""")

/** The text of a file that someone chose, whatever letters it is written in, see apps/web/src/client/text.ts. */
fun textOf(bytes: ByteArray): String {
    val start = String(bytes, 0, minOf(bytes.size, 200), Charsets.ISO_8859_1)
    // Java finds out itself which of the two bytes comes first.
    if (start.startsWith("\u00ff\u00fe") || start.startsWith("\u00fe\u00ff")) return String(bytes, Charsets.UTF_16)
    return runCatching { bytes.decodeToString(throwOnInvalidSequence = true) }.getOrElse {
        val declared = DECLARED.find(start)?.groupValues?.get(1).orEmpty()
        // Nothing, or a name that nobody knows.
        String(bytes, runCatching { Charset.forName(declared) }.getOrElse { Charset.forName("windows-1252") })
    }
}
