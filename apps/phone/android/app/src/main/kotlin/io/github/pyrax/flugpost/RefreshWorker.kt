package io.github.pyrax.flugpost

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.minutes

/** Looks for news while the app is closed. It runs the same engine as the app, only without showing the page. */
class RefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.Main) {
        // While the app is open, its own engine does the work.
        if (MainActivity.isVisible) return@withContext Result.success()
        val signal = CompletableDeferred<Unit>()
        done = signal
        val page = Page.build(applicationContext)
        try {
            Page.start(page, Page.surroundings(applicationContext) + mapOf("background" to true))
            withTimeoutOrNull(8.minutes) { signal.await() }
        } finally {
            page.destroy()
            done = null
        }
        Result.success()
    }

    companion object {
        @Volatile
        private var done: CompletableDeferred<Unit>? = null

        fun finish() {
            done?.complete(Unit)
        }

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<RefreshWorker>(30, TimeUnit.MINUTES)
                .setInitialDelay(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork("refresh", ExistingPeriodicWorkPolicy.UPDATE, request)
        }
    }
}
