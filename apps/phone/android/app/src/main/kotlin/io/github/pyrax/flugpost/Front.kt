package io.github.pyrax.flugpost

import android.content.Context
import android.util.AtomicFile
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.listener.BaseRequestListener
import com.facebook.imagepipeline.request.ImageRequest
import org.json.JSONArray
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** What Home showed last. The next start shows it at once, before the engine is there, see packages/app/src/front.ts. */
object Front {
    private fun file(context: Context) = AtomicFile(File(context.filesDir, "front.json"))

    /** Another version of the app may expect something else in there, so it begins without. */
    private fun version(context: Context) =
        "${context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}\n"

    fun keep(context: Context, front: String, photos: JSONArray) {
        file(context).run {
            val out = startWrite()
            try {
                out.write((version(context) + front).toByteArray())
                finishWrite(out)
            } catch (error: Exception) {
                failWrite(out)
                throw error
            }
        }
        // News from the background have photos that nobody has seen yet.
        for (index in 0 until photos.length()) {
            Fresco.getImagePipeline().prefetchToDiskCache(ImageRequest.fromUri(photos.getString(index)), null)
        }
    }

    fun read(context: Context): String = runCatching {
        val text = file(context).readFully().decodeToString()
        val version = version(context)
        if (text.startsWith(version)) text.removePrefix(version) else ""
    }.getOrDefault("")
}

/** Knows whether the pictures of the page are there. */
object Pictures : BaseRequestListener() {
    private val loading = ConcurrentHashMap.newKeySet<String>()

    @Volatile
    private var hasBegun = false
    val areThere get() = hasBegun && loading.isEmpty()

    override fun onRequestStart(request: ImageRequest, context: Any?, id: String, isPrefetch: Boolean) {
        if (isPrefetch) return
        loading += id
        hasBegun = true
    }

    override fun onRequestSuccess(request: ImageRequest, id: String, isPrefetch: Boolean) {
        loading -= id
    }

    override fun onRequestFailure(request: ImageRequest, id: String, error: Throwable, isPrefetch: Boolean) {
        loading -= id
    }

    override fun onRequestCancellation(id: String) {
        loading -= id
    }
}
