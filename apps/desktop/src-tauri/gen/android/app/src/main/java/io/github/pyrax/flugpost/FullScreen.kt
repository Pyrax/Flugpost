package io.github.pyrax.flugpost

import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Shows videos on the whole screen, which the client of Tauri refuses. That one still lets people choose the files that a
 * plugin asks for. The app itself does it in Phone.kt, and it needs neither the camera nor the place.
 */
class FullScreen(private val activity: MainActivity) : WebChromeClient() {
    private var other: WebChromeClient? = null
    private var video: View? = null
    private var whenOver: CustomViewCallback? = null

    fun replaceIn(web: WebView) {
        if (web.webChromeClient === this) return
        other = web.webChromeClient
        web.webChromeClient = this
    }

    override fun onShowFileChooser(web: WebView, answer: ValueCallback<Array<Uri>>, wish: FileChooserParams): Boolean =
        other?.onShowFileChooser(web, answer, wish) ?: false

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
