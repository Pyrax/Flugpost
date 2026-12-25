package io.github.pyrax.flugpost

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Bundle
import android.os.IBinder
import android.os.SystemClock
import android.view.KeyEvent
import android.view.ViewConfiguration
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat

/**
 * Keeps the app at work while it reads aloud or plays a podcast and something else is on the screen. Shows what is heard,
 * with buttons to pause and to skip, which headphones and the lock screen have too.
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
            override fun onFastForward() = act(NEXT)
            override fun onRewind() = act(PREVIOUS)
            override fun onCustomAction(action: String, extras: Bundle?) = act(action)
            override fun onSeekTo(at: Long) {
                playing?.go(at)
            }
            override fun onStop() = act(STOP)
            override fun onMediaButtonEvent(intent: Intent) = skip(intent) || super.onMediaButtonEvent(intent)
        })
        session.setSessionActivity(openApp())
        session.isActive = true
        current = this
        ContextCompat.registerReceiver(
            this,
            headphones,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        show()
    }

    /** They were pulled out, and nobody wants to hear the rest from the loudspeaker. */
    private val headphones = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (playing?.isPaused == false) act(PAUSE)
        }
    }

    /** Android asks for a notification each time that it starts a service, also when nothing is left to hear by then. */
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        show()
        intent?.action?.let(::act)
        if (playing == null) finish()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (current === this) current = null
        unregisterReceiver(headphones)
        session.release()
        super.onDestroy()
    }

    /** The state says that no other track follows, and then Android keeps these buttons of headphones to itself. */
    private fun skip(intent: Intent): Boolean {
        val key = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_KEY_EVENT, KeyEvent::class.java) ?: return false
        val isPress = key.action == KeyEvent.ACTION_DOWN && key.repeatCount == 0
        val action = when (key.keyCode) {
            KeyEvent.KEYCODE_MEDIA_NEXT -> NEXT
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> PREVIOUS
            KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                if (isPress) pressOnlyButton()
                return false
            }
            else -> return false
        }
        if (isPress) act(action)
        return true
    }

    private var pressedAt = 0L

    /** Two quick presses of the only button go on, too. Android itself then forgets the pause of the first one. */
    private fun pressOnlyButton() {
        val now = SystemClock.uptimeMillis()
        val isSecond = now - pressedAt < ViewConfiguration.getDoubleTapTimeout()
        pressedAt = if (isSecond) 0 else now
        if (isSecond) act(NEXT)
    }

    private fun act(action: String) {
        when (action) {
            PLAY -> playing?.goOn()
            PAUSE -> playing?.rest()
            NEXT -> playing?.skip(1)
            PREVIOUS -> playing?.skip(-1)
            STOP -> playing?.leave()
        }
    }

    private fun finish() {
        current = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun show() {
        val now = playing
        val title = now?.title.orEmpty()
        val isPaused = now?.isPaused == true
        val place = now?.place
        val about = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, getString(R.string.app_name))
        if (place != null && place.length > 0) about.putLong(MediaMetadata.METADATA_KEY_DURATION, place.length)
        session.setMetadata(about.build())
        session.setPlaybackState(state(isPaused, place))
        startForeground(NOTE, note(title, isPaused, place))
    }

    private fun state(isPaused: Boolean, place: Place?): PlaybackState {
        val basics = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_STOP
        val state = if (isPaused) PlaybackState.STATE_PAUSED else PlaybackState.STATE_PLAYING
        val next = PlaybackState.Builder()
        // Android would call its own buttons the previous and the next track, and it has none for some seconds.
        if (place == null) return next
            .setActions(basics)
            .addCustomAction(PREVIOUS, LINES_BACK, android.R.drawable.ic_media_previous)
            .addCustomAction(NEXT, LINES_ON, android.R.drawable.ic_media_next)
            .setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (isPaused) 0f else 1f)
            .build()
        return next
            .setActions(
                basics or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_REWIND,
            )
            .addCustomAction(PREVIOUS, BACK, android.R.drawable.ic_media_rew)
            .addCustomAction(NEXT, ON, android.R.drawable.ic_media_ff)
            .setState(state, place.at, if (isPaused) 0f else place.rate, place.since)
            .build()
    }

    /** Since Android 13 the buttons come from the session above, and before that from here. */
    private fun note(title: String, isPaused: Boolean, place: Place?): Notification =
        Notification.Builder(this, Notes.READING)
            .setSmallIcon(R.drawable.ic_note)
            .setColor(getColor(R.color.start))
            .setContentTitle(title)
            .setContentIntent(openApp())
            .setDeleteIntent(button(STOP))
            .setOngoing(!isPaused)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(
                if (place == null) button(android.R.drawable.ic_media_previous, PREVIOUS, LINES_BACK)
                else button(android.R.drawable.ic_media_rew, PREVIOUS, BACK),
            )
            .addAction(
                if (isPaused) button(android.R.drawable.ic_media_play, PLAY) else button(android.R.drawable.ic_media_pause, PAUSE),
            )
            .addAction(
                if (place == null) button(android.R.drawable.ic_media_next, NEXT, LINES_ON)
                else button(android.R.drawable.ic_media_ff, NEXT, ON),
            )
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()

    private fun button(icon: Int, action: String, name: String = action) =
        Notification.Action.Builder(Icon.createWithResource(this, icon), name, button(action)).build()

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
        private const val ON = "30 seconds on"
        private const val BACK = "15 seconds back"
        private const val LINES_ON = "Forward a few sentences"
        private const val LINES_BACK = "Back a few sentences"

        private var current: ReadingService? = null

        /** What began last. */
        private var playing: Playing? = null

        /** Shows what is heard now. The person has just touched the app, so Android lets it start. */
        fun show(context: Context, next: Playing) {
            // A voice that stops because of a podcast says so after the podcast has begun.
            if (next.isPaused && playing !== next) return
            playing = next
            val service = current
            if (service != null) return service.show()
            start(context)
        }

        /** Something that took long to begin may have found the app out of sight, and then Android refused. */
        fun showAgain(context: Context) {
            if (current == null && playing?.isPaused == false) start(context)
        }

        private fun start(context: Context) {
            try {
                context.startForegroundService(Intent(context, ReadingService::class.java))
            } catch (_: IllegalStateException) {
                // Nobody sees the app any more. It then reads as long as Android lets it.
            }
        }

        fun end(last: Playing) {
            if (playing !== last) return
            playing = null
            current?.finish()
        }
    }
}
