package io.github.pyrax.flugpost

/**
 * Only for what is not UTF-8, and what can be read here is not UTF-16. ISO-8859-1 has no curly quotes, but most programs
 * that name it write them.
 */
private val DECLARED =
    Regex("""^\s*<\?xml[^>]*encoding=["'](?!utf|iso-8859-1["'])([\w-]+)""", RegexOption.IGNORE_CASE)

/** The text of a file that someone chose, whatever letters it is written in, see apps/web/src/client/text.ts. */
fun textOf(bytes: ByteArray): String {
    val start = String(bytes, 0, minOf(bytes.size, 200), Charsets.ISO_8859_1)
    // Java finds out itself which of the two bytes comes first.
    if (start.startsWith("\u00ff\u00fe") || start.startsWith("\u00fe\u00ff")) return String(bytes, Charsets.UTF_16)
    runCatching { return bytes.decodeToString(throwOnInvalidSequence = true) }
    // Some programs cut a title in the middle of a letter. The others are still UTF-8 then.
    val text = bytes.decodeToString()
    if (text.count { it in '\u0080'..'\ufffc' } > text.count { it == '\ufffd' }) return text
    // This fails without a name and with one that nobody knows.
    val letters = runCatching { charset(DECLARED.find(start)!!.groupValues[1]) }
    return String(bytes, letters.getOrElse { charset("windows-1252") })
}
