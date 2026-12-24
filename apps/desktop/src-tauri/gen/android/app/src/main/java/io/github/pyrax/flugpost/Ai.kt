package io.github.pyrax.flugpost

import android.content.Context
import com.google.mlkit.common.MlKit
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.common.GenAiException.ErrorCode
import com.google.mlkit.genai.prompt.Candidate
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.GenerativeModel
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Gemini Nano, the AI that Android brings along on some phones. It lives in an app of Android called AICore, and
 * answers only an app that is on the screen. What the answers mean is in packages/core/src/ai/device.ts.
 */
object Ai {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** The phone answers one question after the other. */
    private val line = Mutex()
    private var model: GenerativeModel? = null
    private var loading: Job? = null

    @Volatile private var loaded = 0L

    @Volatile private var total = 0L

    @Volatile private var hasFailed = false

    /** Until then, the app has used up what Android lets it use. */
    @Volatile private var tiredUntil = 0L

    /** Nothing of Google starts before someone asks for it, see AndroidManifest.xml. */
    @Synchronized
    private fun model(app: Context): GenerativeModel = model ?: run {
        MlKit.initialize(app)
        Generation.getClient().also { model = it }
    }

    suspend fun look(app: Context): Map<String, Any> = mapOf(
        "state" to state(app),
        "isAwake" to isAwake(),
        "loaded" to loaded,
        "total" to total,
        "hasFailed" to hasFailed,
    )

    private suspend fun state(app: Context): String {
        if (!hasAiCore(app)) return "never"
        if (System.currentTimeMillis() < tiredUntil) return "tired"
        return try {
            when (model(app).checkStatus()) {
                FeatureStatus.AVAILABLE -> "ready"
                FeatureStatus.DOWNLOADING -> "loading"
                FeatureStatus.DOWNLOADABLE -> if (loading?.isActive == true) "loading" else "missing"
                // Google says the same when a phone does not have it and when it has not fetched its settings yet.
                else -> "later"
            }
        } catch (error: Exception) {
            if ((error as? GenAiException)?.errorCode == ErrorCode.NEEDS_SYSTEM_UPDATE) "old" else "later"
        }
    }

    private fun hasAiCore(app: Context) = runCatching { app.packageManager.getPackageInfo("com.google.android.aicore", 0) }.isSuccess

    @Synchronized
    fun load(app: Context) {
        if (loading?.isActive == true) return
        hasFailed = false
        loading = scope.launch {
            try {
                model(app).download().collect { status ->
                    when (status) {
                        is DownloadStatus.DownloadStarted -> total = status.bytesToDownload
                        is DownloadStatus.DownloadProgress -> loaded = status.totalBytesDownloaded
                        is DownloadStatus.DownloadFailed -> hasFailed = true
                        else -> Unit
                    }
                }
            } catch (_: Throwable) {
                hasFailed = true
            }
        }
    }

    /** The next question waits for this one, so it has an end. */
    suspend fun ask(app: Context, question: String, maxTokens: Int): Map<String, Any> = line.withLock {
        val before = MainActivity.timesAway
        val answer = withTimeoutOrNull(240_000) { askPatiently(app, question, maxTokens, 1_000) }
            ?: mapOf("problem" to "failed", "detail" to "It took more than four minutes.")
        // What broke off while the app was away is no failure, also when the person is back already.
        val wasAway = !isAwake() || MainActivity.timesAway != before
        if ("problem" in answer && wasAway) answer + ("problem" to "asleep") else answer
    }

    private suspend fun askPatiently(app: Context, question: String, maxTokens: Int, pause: Long): Map<String, Any> = try {
        answer(app, question, maxTokens)
    } catch (error: Exception) {
        // The library also cancels things of its own. Only when time is up, this ends here.
        currentCoroutineContext().ensureActive()
        val code = (error as? GenAiException)?.errorCode
        if (code == ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED) tiredUntil = System.currentTimeMillis() + 3_600_000
        if (code == ErrorCode.BUSY && pause <= 8_000 && isAwake()) {
            delay(pause)
            askPatiently(app, question, maxTokens, pause * 2)
        } else {
            mapOf("problem" to problemOf(code), "detail" to "$code $error")
        }
    }

    private suspend fun answer(app: Context, question: String, maxTokens: Int): Map<String, Any> {
        val request = generateContentRequest(TextPart(question)) {
            temperature = 0.2f
            maxOutputTokens = maxTokens
        }
        val found = model(app).generateContent(request).candidates.firstOrNull()
        return when {
            found == null || found.text.isBlank() -> mapOf("problem" to "refused")
            else -> mapOf("text" to found.text, "isCut" to (found.finishReason == Candidate.FinishReason.MAX_TOKENS))
        }
    }

    private fun problemOf(code: Int?) = when (code) {
        ErrorCode.BACKGROUND_USE_BLOCKED -> "asleep"
        ErrorCode.BUSY, ErrorCode.PER_APP_BATTERY_USE_QUOTA_EXCEEDED -> "busy"
        ErrorCode.REQUEST_PROCESSING_ERROR, ErrorCode.RESPONSE_PROCESSING_ERROR, ErrorCode.RESPONSE_GENERATION_ERROR -> "refused"
        ErrorCode.REQUEST_TOO_LARGE -> "long"
        ErrorCode.NOT_AVAILABLE, ErrorCode.AICORE_INCOMPATIBLE, ErrorCode.NEEDS_SYSTEM_UPDATE -> "gone"
        else -> "failed"
    }

    private fun isAwake() = MainActivity.current?.get()?.isVisible == true
}
