package io.github.pyrax.flugpost

import android.content.pm.ActivityInfo
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Shows videos on the whole screen, which the client of Tauri refuses. The rest of that client asks for the camera, the
 * place and files, and the app needs none of it, see Phone.kt for files.
 */
class FullScreen(private val activity: MainActivity) : WebChromeClient() {
    private var video: View? = null
    private var whenOver: CustomViewCallback? = null

    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        if (video != null) return callback.onCustomViewHidden()
        video = view
        whenOver = callback
        view.setBackgroundColor(Color.BLACK)
        view.keepScreenOn = true
        val everything = ViewGroup.LayoutParams.MATCH_PARENT
        (activity.window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(everything, everything))
        bars().systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars().hide(WindowInsetsCompat.Type.systemBars())
        // Whoever turns the phone now wants a larger picture, also when the screen normally does not turn.
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR
    }

    override fun onHideCustomView() {
        leave()
    }

    /** Tells whether there was a video to leave. */
    fun leave(): Boolean {
        val view = video ?: return false
        video = null
        (view.parent as? ViewGroup)?.removeView(view)
        bars().show(WindowInsetsCompat.Type.systemBars())
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        whenOver?.onCustomViewHidden()
        whenOver = null
        return true
    }

    private fun bars() = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
}
