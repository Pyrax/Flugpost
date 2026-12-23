package io.github.pyrax.flugpost

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import org.json.JSONObject
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.random.Random

/** Plays the sounds of the themes. They are recipes made of tones, the same that the web app uses. */
object Sounds {
    private const val RATE = 44_100
    private val thread = Executors.newSingleThreadExecutor()
    private val made = HashMap<String, ShortArray>()

    fun play(sound: String) = thread.execute {
        val recipe = JSONObject(sound)
        val samples = made.getOrPut(recipe.getJSONObject("recipe").toString()) { make(recipe.getJSONObject("recipe")) }
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(samples.size * 2)
            .build()
        track.write(samples, 0, samples.size)
        track.setVolume(recipe.getDouble("volume").toFloat())
        track.play()
        Thread.sleep(samples.size * 1000L / RATE + 60)
        track.release()
    }

    private fun make(recipe: JSONObject): ShortArray {
        val tones = recipe.getJSONArray("tones")
        val room = recipe.optDouble("room", 0.0)
        val list = (0 until tones.length()).map(tones::getJSONObject)
        val length = list.maxOf { it.optDouble("at", 0.0) + it.getDouble("length") }
        val sound = DoubleArray(((length + if (room > 0) 900 else 30) * RATE / 1000).toInt())
        for (tone in list) add(tone, sound)
        if (room > 0) echo(sound, room)
        return ShortArray(sound.size) { (sound[it].coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort() }
    }

    private fun add(tone: JSONObject, sound: DoubleArray) {
        val start = (tone.optDouble("at", 0.0) * RATE / 1000).toInt()
        val count = (tone.getDouble("length") * RATE / 1000).toInt()
        val from = tone.getDouble("from")
        val to = tone.optDouble("to", from)
        val gain = tone.getDouble("gain")
        val attack = min(tone.optDouble("attack", 4.0) * RATE / 1000, count / 2.0)
        val wave = tone.getString("wave")
        val random = Random(7)
        var phase = 0.0
        var low = 0.0
        var band = 0.0
        for (index in 0 until count) {
            val pitch = from * (to / from).pow(index.toDouble() / count)
            phase = (phase + pitch / RATE) % 1.0
            val value = when (wave) {
                "sine" -> sin(2 * PI * phase)
                "triangle" -> 4 * abs(phase - 0.5) - 1
                "square" -> if (phase < 0.5) 1.0 else -1.0
                "sawtooth" -> 2 * phase - 1
                else -> {
                    // Noise through a filter that lets only the pitch and its neighbors pass.
                    val width = 2 * sin(PI * min(pitch, RATE / 6.0) / RATE)
                    low += width * band
                    val high = random.nextDouble(-1.0, 1.0) - low - band / 0.9
                    band += width * high
                    band
                }
            }
            val level = if (index < attack) {
                0.0001 * (gain / 0.0001).pow(index / attack)
            } else {
                gain * (0.0001 / gain).pow((index - attack) / max(1.0, count - attack))
            }
            if (start + index < sound.size) sound[start + index] += value * level
        }
    }

    /** Four echoes of different length sound like a large room. */
    private fun echo(sound: DoubleArray, room: Double) {
        val wet = DoubleArray(sound.size)
        for ((delay, keep) in listOf(1557 to 0.78, 1617 to 0.77, 1491 to 0.79, 1422 to 0.8)) {
            val line = DoubleArray(delay)
            for (index in sound.indices) {
                val old = line[index % delay]
                line[index % delay] = sound[index] + old * keep
                wet[index] += old
            }
        }
        val end = min(sound.size, RATE / 5)
        for (index in sound.indices) {
            val fade = min(1.0, (sound.size - index) / end.toDouble())
            sound[index] += wet[index] * room * 0.12 * fade
        }
    }
}
