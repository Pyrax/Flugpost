package io.github.pyrax.flugpost

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.minutes

/** Looks for news while nobody sees the app. */
class RefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.Main) {
        val window = MainActivity.current?.get()
        // On the screen, the app looks for news by itself.
        if (window?.isVisible == true) return@withContext Result.success()
        val signal = CompletableDeferred<Unit>()
        end = { signal.complete(Unit) }
        // Android may have kept the app, and then its engine is still there.
        val page = if (window?.lookForNews() == true) null else BackgroundPage(applicationContext) { finish() }
        try {
            if (page != null) {
                withContext(Dispatchers.IO) { Engine.open(databaseOf(applicationContext)) }
                page.start()
            }
            withTimeoutOrNull(8.minutes) { signal.await() }
        } finally {
            page?.close()
            end = null
        }
        Result.success()
    }

    companion object {
        /** Ends the round that is running, because it is done or because someone opens the app. */
        private var end: (() -> Unit)? = null

        fun finish() {
            end?.invoke()
        }

        private fun databaseOf(context: Context): String {
            val file = context.getDatabasePath("flugpost.db")
            file.parentFile?.mkdirs()
            return file.path
        }

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<RefreshWorker>(30, TimeUnit.MINUTES)
                .setInitialDelay(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork("refresh", ExistingPeriodicWorkPolicy.UPDATE, request)
        }

        /** Nobody wants to wait half an hour in a test. */
        fun soon(context: Context) {
            val request = OneTimeWorkRequestBuilder<RefreshWorker>().setInitialDelay(20, TimeUnit.SECONDS).build()
            WorkManager.getInstance(context).enqueue(request)
        }
    }
}
