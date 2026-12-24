package io.github.pyrax.flugpost

import okhttp3.Call
import okhttp3.Headers
import okhttp3.Headers.Companion.toHeaders
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.nio.charset.Charset
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/** The requests of the engine. Websites do not allow them from a page, so they go through here. */
object Network {
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build()
    private val streams = ConcurrentHashMap<Double, Call>()

    private fun headersOf(options: JSONObject): Map<String, String> {
        val headers = options.optJSONObject("headers") ?: return emptyMap()
        return headers.keys().asSequence().associateWith(headers::getString)
    }

    private fun request(url: HttpUrl, method: String, headers: Map<String, String>, body: String?): Request {
        val content = body?.toByteArray()?.toRequestBody() ?: if (method == "GET") null else ByteArray(0).toRequestBody()
        return Request.Builder().url(url).headers(headers.toHeaders()).method(method, content).build()
    }

    /** One page, feed or answer as text, after all redirects. The counterpart of httpOver() in the engine. */
    fun fetch(options: JSONObject): JSONObject {
        val limit = options.optLong("maxBytes", 12_000_000)
        // The usual ten seconds for each part would end a large upload that a storage takes a while to answer.
        val time = options.optLong("timeout", 20_000)
        val timed = client.newBuilder()
            .callTimeout(time, TimeUnit.MILLISECONDS)
            .readTimeout(time, TimeUnit.MILLISECONDS)
            .writeTimeout(time, TimeUnit.MILLISECONDS)
            .build()
        var headers = headersOf(options)
        var method = options.optString("method", "GET")
        var body = if (options.has("body")) options.getString("body") else null
        var url = options.getString("url").toHttpUrl()
        val isOwn = options.optBoolean("own")
        val startedAtHome = isAtHome(url)
        var isPermanent = true
        var turnedToGet = false
        repeat(7) { hop ->
            timed.newCall(request(url, method, headers, body)).execute().use { response ->
                val location = response.header("Location")
                val next = if (response.code in REDIRECTS && location != null) url.resolve(location) else null
                if (next == null) {
                    val source = response.body?.source()
                    val isLarge = source != null && source.request(limit + 1)
                    if (isLarge && !options.optBoolean("onlyStart")) throw IOException("This page is too large.")
                    val bytes = (if (isLarge) source?.readByteArray(limit) else source?.readByteArray()) ?: ByteArray(0)
                    return JSONObject()
                        .put("status", response.code)
                        .put("url", url.toString())
                        .put("text", String(bytes, charsetOf(bytes, response.header("Content-Type"))))
                        .put("headers", toJson(response.headers))
                        .apply {
                            if (hop > 0 && isPermanent) put("movedTo", url.toString())
                            if (turnedToGet) put("turnedToGet", true)
                        }
                }
                isPermanent = isPermanent && (response.code == 301 || response.code == 308)
                if (!isOwn && !startedAtHome && isAtHome(next))
                    throw IOException("This website leads to an address on your own network.")
                // A key for one website must not follow the redirect to another. Services have many names for its header.
                val isSame = next.host == url.host && isUsualOrEqual(url, next)
                if (!isSame || (url.isHttps && !next.isHttps)) headers = headers.filterKeys { it.lowercase() in HARMLESS }
                // Many servers at home only send people to their address with https, and mean the same request there.
                val isMeant = response.code > 303 || (isSame && next.encodedPath == url.encodedPath)
                if (method != "GET" && (response.code == 303 || !isMeant)) {
                    method = "GET"
                    body = null
                    turnedToGet = true
                }
                url = next
            }
        }
        throw IOException("This address leads in circles.")
    }

    /** The same port, or the usual ports of http and https. */
    private fun isUsualOrEqual(a: HttpUrl, b: HttpUrl) =
        a.port == b.port || (a.port == HttpUrl.defaultPort(a.scheme) && b.port == HttpUrl.defaultPort(b.scheme))

    /** Whether an address names this device or the network at home. The counterpart of isAtHome() in the engine. */
    private fun isAtHome(url: HttpUrl): Boolean {
        val host = url.host.trimEnd('.')
        if (host.contains(':')) return host == "::" || host == "::1" || HOME_V6.containsMatchIn(host)
        return HOME_V4.containsMatchIn(host) || !host.contains('.') || HOME_NAMES.containsMatchIn(host)
    }

    /** Answers of AI services arrive in pieces. */
    fun stream(id: Double, options: JSONObject, onStart: (JSONObject) -> Unit, onPart: (String) -> Unit) {
        val patient = client.newBuilder().readTimeout(5, TimeUnit.MINUTES).followRedirects(true).build()
        val body = if (options.has("body")) options.getString("body") else null
        val call = patient.newCall(
            request(options.getString("url").toHttpUrl(), options.optString("method", "GET"), headersOf(options), body),
        )
        streams[id] = call
        try {
            call.execute().use { response ->
                onStart(JSONObject().put("status", response.code).put("headers", toJson(response.headers)))
                val source = response.body?.source() ?: return
                // Whole lines, so that no letter is cut in half between two parts.
                while (true) {
                    val line = source.readUtf8Line() ?: break
                    onPart(line + "\n")
                }
            }
        } finally {
            streams.remove(id)
        }
    }

    fun cancel(id: Double) {
        streams.remove(id)?.cancel()
    }

    private fun toJson(headers: Headers) = JSONObject().apply {
        for ((name, value) in headers) put(name.lowercase(), value)
    }

    /** The charset from the header, the byte order mark, the XML declaration or the page itself. */
    private fun charsetOf(bytes: ByteArray, contentType: String?): Charset {
        if (bytes.size > 2 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte()) return Charsets.UTF_8
        // UTF_16 reads the mark itself and leaves it out.
        if (bytes.size > 1 && setOf(bytes[0], bytes[1]) == setOf(0xFE.toByte(), 0xFF.toByte())) return Charsets.UTF_16
        val head = String(bytes, 0, minOf(bytes.size, 1024), Charsets.ISO_8859_1)
        val name = CHARSETS.firstNotNullOfOrNull { (pattern, inHeader) ->
            pattern.find(if (inHeader) contentType.orEmpty() else head)?.groupValues?.get(1)
        } ?: return Charsets.UTF_8
        // Browsers read Latin-1 as its larger brother from Windows, and pages rely on it.
        val real = if (name.equals("iso-8859-1", true) || name.equals("latin1", true)) "windows-1252" else name
        return runCatching { Charset.forName(real) }.getOrDefault(Charsets.UTF_8)
    }

    private val REDIRECTS = setOf(301, 302, 303, 307, 308)

    /** Headers that may follow a redirect to another website. Any other could be a key. */
    private val HARMLESS =
        setOf("accept", "accept-language", "content-type", "if-modified-since", "if-none-match", "user-agent")
    private val HOME_V4 = Regex(
        "^(0|10|127|169\\.254|192\\.168|172\\.(1[6-9]|2\\d|3[01])|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7]))\\.[\\d.]+$",
    )
    private val HOME_V6 = Regex("^(::ffff:|f[cd]|fe[89ab])")
    private val HOME_NAMES = Regex("\\.(local|localhost|lan|internal|home|home\\.arpa)$|(^|\\.)fritz\\.box$")
    private val CHARSETS = listOf(
        Regex("charset=[\"']?([\\w-]+)", RegexOption.IGNORE_CASE) to true,
        Regex("<\\?xml[^>]*encoding=[\"']([\\w-]+)", RegexOption.IGNORE_CASE) to false,
        Regex("<meta[^>]*charset=[\"']?([\\w-]+)", RegexOption.IGNORE_CASE) to false,
    )
}
