package io.github.pyrax.flugpost

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import kotlin.time.Duration.Companion.minutes

/** Looks for news while nobody sees the app. Android starts it, and leaves the app its processor until it is done. */
class RefreshJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        val window = MainActivity.current?.get()
        // On the screen, the app looks for news by itself.
        if (window?.isVisible == true) return false
        // Android may have kept the app, and then its engine is still there.
        val page = if (window?.lookForNews() == true) null else BackgroundPage(applicationContext) { finish() }
        end = {
            page?.close()
            jobFinished(params, false)
        }
        // Android itself would end it after ten minutes.
        main.postDelayed(late, 8.minutes.inWholeMilliseconds)
        try {
            page?.start()
        } catch (error: Throwable) {
            // While Android updates its web view, there is none.
            Log.w("Flugpost", error)
            finish()
        }
        return true
    }

    /** The network is gone, for example. True asks for another try. */
    override fun onStopJob(params: JobParameters): Boolean {
        finish()
        return true
    }

    companion object {
        private const val ID = 1
        private val every = 30.minutes.inWholeMilliseconds
        private val main = Handler(Looper.getMainLooper())
        private val late = Runnable { finish() }

        private var end: (() -> Unit)? = null

        /** Ends the round that is running, because it is done or because someone opens the app. */
        fun finish() {
            main.removeCallbacks(late)
            val last = end
            end = null
            last?.invoke()
        }

        fun schedule(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            // Asking again would begin the half hour anew each time.
            if (jobs.getPendingJob(ID)?.intervalMillis == every) return
            jobs.schedule(
                JobInfo.Builder(ID, ComponentName(context, RefreshJob::class.java))
                    .setPeriodic(every)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)
                    .build(),
            )
        }
    }
}
