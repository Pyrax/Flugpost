package io.github.pyrax.flugpost

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.IBinder

/**
 * Keeps the app at work while it reads aloud and something else is on the screen. Shows what is read, with buttons to
 * pause and to skip, which headphones and the lock screen have too.
 */
class ReadingService : Service() {
    private lateinit var session: MediaSession

    override fun onBind(intent: Intent): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        session = MediaSession(this, "Flugpost")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() = act(PLAY)
            override fun onPause() = act(PAUSE)
            override fun onSkipToNext() = act(NEXT)
            override fun onSkipToPrevious() = act(PREVIOUS)
            override fun onStop() = act(STOP)
        })
        session.setSessionActivity(openApp())
        session.isActive = true
        current = this
        show()
    }

    /** Android asks for a notification each time that it starts a service, also when nothing is left to read by then. */
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        show()
        intent?.action?.let(::act)
        if (Voice.reading == null) finish()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (current === this) current = null
        session.release()
        super.onDestroy()
    }

    private fun act(action: String) {
        when (action) {
            PLAY -> Voice.goOn()
            PAUSE -> Voice.rest()
            NEXT -> Voice.skip(1)
            PREVIOUS -> Voice.skip(-1)
            STOP -> Voice.leave()
        }
    }

    private fun finish() {
        current = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun show() {
        val reading = Voice.reading
        val isPaused = reading?.isPaused == true
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, reading?.title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, getString(R.string.app_name))
                .build(),
        )
        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP,
                )
                .setState(
                    if (isPaused) PlaybackState.STATE_PAUSED else PlaybackState.STATE_PLAYING,
                    PlaybackState.PLAYBACK_POSITION_UNKNOWN,
                    if (isPaused) 0f else 1f,
                )
                .build(),
        )
        startForeground(NOTE, note(reading?.title.orEmpty(), isPaused))
    }

    /** Since Android 13 the buttons come from the session above, and before that from here. */
    private fun note(title: String, isPaused: Boolean): Notification =
        Notification.Builder(this, Notes.READING)
            .setSmallIcon(R.drawable.ic_note)
            .setColor(getColor(R.color.start))
            .setContentTitle(title)
            .setContentIntent(openApp())
            .setDeleteIntent(button(STOP))
            .setOngoing(!isPaused)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(button(android.R.drawable.ic_media_previous, PREVIOUS))
            .addAction(
                if (isPaused) button(android.R.drawable.ic_media_play, PLAY) else button(android.R.drawable.ic_media_pause, PAUSE),
            )
            .addAction(button(android.R.drawable.ic_media_next, NEXT))
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()

    private fun button(icon: Int, action: String) =
        Notification.Action.Builder(Icon.createWithResource(this, icon), action, button(action)).build()

    private fun button(action: String): PendingIntent =
        PendingIntent.getService(this, 0, Intent(this, ReadingService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)

    private fun openApp(): PendingIntent = PendingIntent.getActivity(
        this,
        0,
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE,
    )

    companion object {
        private const val NOTE = 2
        private const val PLAY = "Play"
        private const val PAUSE = "Pause"
        private const val NEXT = "Next"
        private const val PREVIOUS = "Previous"
        private const val STOP = "Stop"

        private var current: ReadingService? = null

        /** Shows what is read now. The person has just touched the app, so Android lets it start. */
        fun show(context: Context) {
            val service = current
            if (service != null) return service.show()
            if (Voice.reading == null) return
            try {
                context.startForegroundService(Intent(context, ReadingService::class.java))
            } catch (_: IllegalStateException) {
                // Nobody sees the app any more. It then reads as long as Android lets it.
            }
        }

        fun end() {
            current?.finish()
        }
    }
}
