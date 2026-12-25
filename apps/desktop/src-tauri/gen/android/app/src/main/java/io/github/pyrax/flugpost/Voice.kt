package io.github.pyrax.flugpost

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import kotlin.time.Duration.Companion.minutes
import org.json.JSONObject

/** A text that is read aloud, in portions of a few lines. The page knows it by its number. */
class Reading(val id: Int, val title: String, val parts: List<String>, val lang: String, var rate: Float, at: Int) {
    var at = at
        set(value) {
            field = value
            spoken = 0
        }

    /** Where in the portion the voice is, so that a message that rings does not send anyone back. */
    var spoken = 0
    var isPaused = false

    /** Something else needs the sound for a moment, such as a call. */
    var isInterrupted = false
}

/**
 * Reads texts aloud with the voices of Android. The page sleeps soon after someone leaves the app, so everything that
 * reading needs is here, and the page only hears how far it is. Everything runs on the main thread.
 */
object Voice : Playing {
    private val main = Handler(Looper.getMainLooper())
    private val sound = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private lateinit var app: Context

    var reading: Reading? = null
        private set
    override val title get() = reading?.title.orEmpty()
    override val isPaused get() = reading?.isPaused != false

    /** Where the text began that the voice was given last. */
    private var spokenBefore = 0

    /** The number of the portion that is spoken. An answer about an earlier one says nothing any more. */
    private var turn = 0
    private val starting = ArrayList<(TextToSpeech?) -> Unit>()
    private var voice: TextToSpeech? = null
    private var focus: AudioFocusRequest? = null

    /** When the timer lets it fall silent, on the clock since the start of the phone. Zero is never. */
    private var sleepAt = 0L
    private val isTimeOver get() = sleepAt != 0L && SystemClock.elapsedRealtime() >= sleepAt

    fun read(context: Context, next: Reading) = main.post {
        app = context
        // While something else has the sound, the new text has to ask for it anew.
        if (reading?.isInterrupted == true) leaveOthers()
        // After a pause it goes on at the same word.
        reading?.let { if (it.isPaused && it.at == next.at && it.parts == next.parts) next.spoken = it.spoken }
        reading = next
        brokenAt = -1
        begin(next)
    }

    override fun goOn() = later {
        val now = reading ?: return@later
        // Someone wants to hear it although the sound belongs to a call, so it has to be asked for anew.
        if (now.isInterrupted) leaveOthers()
        begin(now)
    }

    /** Stays ready to go on. After some minutes it is over for Android, but the page still knows the place. */
    override fun rest() = later { pause() }

    override fun skip(step: Int) = later {
        val now = reading ?: return@later
        now.at = (now.at + step).coerceAtLeast(0)
        if (now.isPaused) tell(now, "paused") else speak()
    }

    /** A new speed counts from the next portion on. */
    fun pace(rate: Float) = main.post { reading?.rate = rate }

    /** The podcasts of the page look at the timer there, because a page that is heard stays awake. */
    fun sleep(after: Long) = main.post {
        // The page ends its timer too, now and then a moment earlier, and a call that is over must not begin the text again.
        val isEnding = sleepAt != 0L && SystemClock.elapsedRealtime() >= sleepAt - 1_000
        if (after == 0L && isEnding && reading?.isInterrupted == true) return@post
        sleepAt = if (after == 0L) 0L else SystemClock.elapsedRealtime() + after
    }

    fun stop() = main.post { end() }

    /** The page keeps the place, in case it was a mistake. */
    override fun leave() = later {
        reading?.let { tell(it, "paused") }
        end()
    }

    private fun later(work: () -> Unit) {
        main.post(work)
    }

    private fun begin(now: Reading) {
        main.removeCallbacks(forgotten)
        // The web view would go on with its podcast or film once the voice gives the sound back, so it loses it for good.
        val isBesideSound = !Sound.isPaused || Sound.isHeard
        if (isBesideSound) Sound.rest()
        if (!listenToOthers(if (isBesideSound) AudioManager.AUDIOFOCUS_GAIN else AudioManager.AUDIOFOCUS_GAIN_TRANSIENT))
            return pause()
        // It ran out in a break, and now someone wants to hear more.
        if (isTimeOver) sleepAt = 0L
        now.isPaused = false
        now.isInterrupted = false
        playSilence()
        speak()
        ReadingService.show(app, this)
    }

    private fun pause(isInterrupted: Boolean = false) {
        val now = reading ?: return
        now.isPaused = true
        now.isInterrupted = isInterrupted
        turn++
        voice?.stop()
        endSilence()
        // Whoever interrupts for a moment gives the sound back, and only then it goes on.
        if (!isInterrupted) leaveOthers()
        main.removeCallbacks(forgotten)
        main.postDelayed(forgotten, 10.minutes.inWholeMilliseconds)
        ReadingService.show(app, this)
        tell(now, "paused")
    }

    private fun fallSilent() {
        sleepAt = 0L
        silenceOthers()
        pause()
    }

    private val forgotten = Runnable { end() }

    private fun end() {
        reading = null
        turn++
        voice?.stop()
        endSilence()
        main.removeCallbacks(forgotten)
        main.removeCallbacks(look)
        leaveOthers()
        ReadingService.end(this)
    }

    /** Speaks the portion whose turn it is, and the next one after it. */
    private fun speak() {
        val now = reading ?: return
        val text = now.parts.getOrNull(now.at)
        if (text == null) {
            if (isTimeOver) silenceOthers()
            tell(now, "over")
            return end()
        }
        // Not in the middle of a sentence.
        if (isTimeOver) return fallSilent()
        val mine = ++turn
        val from = now.spoken
        spokenBefore = from
        start { voice ->
            if (mine != turn) return@start
            val locale = if (now.lang.isEmpty()) Locale.getDefault() else Locale.forLanguageTag(now.lang.replace('_', '-'))
            val isSpoken = voice != null && voice.setLanguage(locale) >= TextToSpeech.LANG_AVAILABLE &&
                voice.setSpeechRate(now.rate) == TextToSpeech.SUCCESS &&
                voice.speak(text.substring(from), TextToSpeech.QUEUE_FLUSH, null, "$mine") == TextToSpeech.SUCCESS
            if (isSpoken) {
                tell(now, "reading")
                silences = 0
                main.removeCallbacks(look)
                main.postDelayed(look, PATIENCE)
            } else tryAgain()
        }
    }

    /**
     * An update of the voices, or another choice in the settings of Android, leaves the old ones without a sound. So the
     * same portion gets one more try with new ones.
     */
    private fun tryAgain() {
        val now = reading ?: return
        voice?.shutdown()
        voice = null
        if (now.at == brokenAt) {
            tell(now, "silent")
            return end()
        }
        brokenAt = now.at
        speak()
    }

    private var brokenAt = -1

    /** Voices that broke down in the middle of a sentence never say that they are done. */
    private val look = object : Runnable {
        override fun run() {
            if (reading?.isPaused != false) return
            silences = if (voice?.isSpeaking == true) 0 else silences + 1
            if (silences < 2) main.postDelayed(this, PATIENCE) else tryAgain()
        }
    }
    private var silences = 0

    private fun start(run: (TextToSpeech?) -> Unit) {
        voice?.let { return run(it) }
        starting += run
        if (starting.size > 1) return
        var made: TextToSpeech? = null
        var isOver = false
        fun end(found: TextToSpeech?) {
            if (isOver) return
            isOver = true
            if (found == null) made?.shutdown()
            found?.setAudioAttributes(sound)
            found?.setOnUtteranceProgressListener(Progress)
            voice = found
            val waiting = starting.toList()
            starting.clear()
            for (run in waiting) run(found)
        }
        made = TextToSpeech(app) { status -> main.post { end(made.takeIf { status == TextToSpeech.SUCCESS }) } }
        // Android says nothing at all when it updates its voices at that moment.
        main.postDelayed({ end(null) }, 10_000)
    }

    /**
     * The buttons of headphones go to the app that played last. The voice belongs to another app, so this one plays
     * silence beside it.
     */
    private var silence: AudioTrack? = null

    private fun playSilence() {
        if (silence != null) return
        val second = 8_000
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(second)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        // Without it only the buttons of headphones are missing.
        silence = runCatching {
            AudioTrack.Builder()
                .setAudioAttributes(sound)
                .setAudioFormat(format)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(2 * second)
                .build()
                .apply {
                    write(ByteArray(2 * second), 0, 2 * second)
                    setLoopPoints(0, second, -1)
                    play()
                }
        }.getOrNull()
    }

    private fun endSilence() {
        silence?.release()
        silence = null
    }

    /** Asks other apps to pause their music, and hears when they need the sound themselves. */
    private fun listenToOthers(way: Int): Boolean {
        if (focus != null) return true
        val request = AudioFocusRequest.Builder(way)
            .setAudioAttributes(sound)
            // Android would only lower the sound of this app, and the voice belongs to another one.
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ onOthers(it) }, main)
            .build()
        if (app.getSystemService(AudioManager::class.java).requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_FAILED)
            return false
        focus = request
        return true
    }

    private fun leaveOthers() {
        val request = focus ?: return
        focus = null
        app.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(request)
    }

    /** Music that was asked to wait for a moment would begin again beside someone who sleeps. */
    private fun silenceOthers() {
        val last = focus ?: return
        focus = null
        listenToOthers(AudioManager.AUDIOFOCUS_GAIN)
        app.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(last)
    }

    private fun onOthers(change: Int) {
        val now = reading ?: return
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> pause()
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK ->
                if (!now.isPaused) pause(isInterrupted = true)
            AudioManager.AUDIOFOCUS_GAIN -> if (now.isInterrupted) if (isTimeOver) fallSilent() else begin(now)
        }
    }

    private fun tell(now: Reading, state: String) {
        val news = JSONObject().put("id", now.id).put("at", now.at).put("state", state)
        MainActivity.current?.get()?.tell("voice", news.toString())
    }

    private object Progress : UtteranceProgressListener() {
        override fun onStart(id: String) = Unit

        /** Some voices never call this, and then a portion starts anew after a break. */
        override fun onRangeStart(id: String, start: Int, end: Int, frame: Int) {
            main.post { if (id == "$turn") reading?.spoken = spokenBefore + start }
        }

        override fun onDone(id: String) {
            main.post {
                val now = reading
                if (id != "$turn" || now == null) return@post
                now.at++
                speak()
            }
        }

        @Deprecated("Android still calls it on some devices.")
        override fun onError(id: String) {
            main.post { if (id == "$turn") tryAgain() }
        }
    }

    private const val PATIENCE = 5_000L
}
