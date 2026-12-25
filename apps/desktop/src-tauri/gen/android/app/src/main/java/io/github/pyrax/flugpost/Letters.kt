package io.github.pyrax.flugpost

import java.nio.ByteBuffer

/** What can be read here is not UTF-16. ISO-8859-1 has no curly quotes, but most programs that name it write them. */
private val DECLARED =
    Regex("""^\s*<\?xml[^>]*encoding=["'](?!utf-?16|iso-8859-1["'])([\w-]+)""", RegexOption.IGNORE_CASE)

/** The text of a file that someone chose, whatever letters it is written in, see apps/web/src/client/text.ts. */
fun textOf(bytes: ByteArray): String {
    val start = String(bytes, 0, minOf(bytes.size, 200), Charsets.ISO_8859_1)
    // Java finds out itself which of the two bytes comes first.
    if (start.startsWith("\u00ff\u00fe") || start.startsWith("\u00fe\u00ff")) return String(bytes, Charsets.UTF_16)
    runCatching { return bytes.decodeToString(throwOnInvalidSequence = true) }
    // Some programs cut a title in the middle of a letter. The others are still UTF-8 then.
    val text = bytes.decodeToString()
    if (text.count { it in '\u0080'..'\ufffc' } > text.count { it == '\ufffd' }) return text
    // This fails without a name, with one that nobody knows and with a wrong one.
    return runCatching { charset(DECLARED.find(start)!!.groupValues[1]).newDecoder().decode(ByteBuffer.wrap(bytes)).toString() }
        .getOrElse { String(bytes, charset("windows-1252")) }
}
