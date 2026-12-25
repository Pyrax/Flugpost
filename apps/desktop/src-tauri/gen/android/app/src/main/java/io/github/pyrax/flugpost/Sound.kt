package io.github.pyrax.flugpost

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import kotlin.time.Duration.Companion.minutes
import org.json.JSONObject

/** Something that goes on while the app is out of sight: a text that is read aloud, or a sound in the page. */
interface Playing {
    val title: String
    val isPaused: Boolean

    /** Where a sound is. Nobody knows how long a voice will take for a text. */
    val place: Place? get() = null

    fun goOn()
    fun rest()

    /** Some seconds or lines on, or back. */
    fun skip(step: Int)
    fun go(at: Long) = Unit

    /** Someone does not want to go on. */
    fun leave()
}

/** Times are in milliseconds. A length of zero is not known, for example of a radio station. */
class Place(val at: Long, val length: Long, val rate: Float) {
    val since = SystemClock.elapsedRealtime()
}

/**
 * A podcast. The page plays it and tells how far it is, and the buttons of Android go to the page, see
 * apps/web/src/client/players.ts.
 */
object Sound : Playing {
    private val main = Handler(Looper.getMainLooper())
    private val forgotten = Runnable { end() }

    /** After a call, or once there is a connection again, the page goes on by itself, so it has to stay awake. */
    private val watch = object : Runnable {
        override fun run() {
            MainActivity.current?.get()?.wake()
            main.postDelayed(this, WATCH)
        }
    }

    override var title = ""
        private set
    override var isPaused = true
        private set
    override var place: Place? = null
        private set

    /** Also true for a film, which has no buttons here because it stops when nobody sees it. */
    var isHeard = false
        private set

    fun show(context: Context, news: JSONObject) = main.post {
        title = news.getString("title")
        isPaused = news.getBoolean("isPaused")
        isHeard = news.getBoolean("isHeard")
        place = Place(news.getLong("at"), news.getLong("length"), news.getDouble("rate").toFloat())
        main.removeCallbacks(forgotten)
        if (news.getBoolean("isOver")) return@post end()
        if (isPaused) main.postDelayed(forgotten, 10.minutes.inWholeMilliseconds)
        main.removeCallbacks(watch)
        if (isPaused || news.getBoolean("isWaiting")) main.postDelayed(watch, WATCH)
        ReadingService.show(context, this)
    }

    override fun goOn() = ask("play")
    override fun rest() = ask("pause")
    override fun skip(step: Int) = ask(if (step > 0) "on" else "back")
    override fun go(at: Long) = ask("go", at)

    override fun leave() {
        end()
        ask("pause")
    }

    fun end() {
        isPaused = true
        main.removeCallbacks(watch)
        ReadingService.end(this)
    }

    private fun ask(act: String, at: Long = 0) {
        val window = MainActivity.current?.get() ?: return
        window.wake()
        window.tell("sound", JSONObject().put("act", act).put("at", at).toString())
    }

    private const val WATCH = 40_000L
}
