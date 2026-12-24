package io.github.pyrax.flugpost

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** Reads texts aloud with the voices of Android. Everything here runs on the main thread. */
object Voice {
    private val main = Handler(Looper.getMainLooper())
    private val sound = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val waiting = HashMap<String, (Boolean) -> Unit>()
    private var next = 0

    /** What was asked last. Android needs a moment to get its voices, and by then it may be something else. */
    private var turn = 0
    private val starting = ArrayList<(TextToSpeech?) -> Unit>()
    private var voice: TextToSpeech? = null
    private var focus: AudioFocusRequest? = null

    /** Answers with true when the text was spoken or stopped, and with false when there is no voice for it. */
    fun say(app: Context, text: String, lang: String, rate: Float, done: (Boolean) -> Unit) = main.post {
        val mine = ++turn
        start(app) { voice ->
            if (mine != turn) return@start done(true)
            val locale = if (lang.isEmpty()) Locale.getDefault() else Locale.forLanguageTag(lang)
            if (voice == null || voice.setLanguage(locale) < TextToSpeech.LANG_AVAILABLE) return@start done(false)
            quiet(app)
            voice.setSpeechRate(rate)
            val id = "${next++}"
            waiting[id] = done
            if (voice.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) finish(id, false)
        }
    }

    fun stop(app: Context) = main.post {
        turn++
        voice?.stop()
        for (id in waiting.keys.toList()) finish(id, true)
        focus?.let { app.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) }
        focus = null
    }

    private fun start(app: Context, run: (TextToSpeech?) -> Unit) {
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

    /** Asks other apps to pause their music. */
    private fun quiet(app: Context) {
        if (focus != null) return
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(sound)
            .build()
        app.getSystemService(AudioManager::class.java).requestAudioFocus(request)
        focus = request
    }

    private fun finish(id: String, spoken: Boolean) {
        waiting.remove(id)?.invoke(spoken)
    }

    private object Progress : UtteranceProgressListener() {
        override fun onStart(id: String) = Unit

        override fun onDone(id: String) {
            main.post { finish(id, true) }
        }

        override fun onStop(id: String, interrupted: Boolean) = onDone(id)

        @Deprecated("Android still calls it on some devices.")
        override fun onError(id: String) {
            main.post { finish(id, false) }
        }
    }
}
