package io.github.pyrax.flugpost.tauri

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.system.exitProcess

/** The window around the web app. It does the same around the page as the app in apps/phone, so that both compare. */
class MainActivity : TauriActivity() {
    private var web: WebView? = null

    @Volatile private var insets = "0 0 0 0"
    @Volatile private var isReady = false

    override fun onCreate(savedInstanceState: Bundle?) {
        val start = installSplashScreen()
        // The start picture stays until the first screen is there, but never for long.
        start.setKeepOnScreenCondition { !isReady }
        enableEdgeToEdge()
        // The page itself lies below the buttons of Android, so they need no gray ground.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        super.onCreate(savedInstanceState)

        val frame = findViewById<View>(android.R.id.content)
        frame.postDelayed({ isReady = true }, 8_000)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, all -> readInsets(view, all) }
    }

    /**
     * The first screen is left like every other app, which stays ready in the background. Closing the window instead
     * would leave Tauri without one, and the next start would show nothing.
     */
    override val handleBackNavigation = false

    override fun onDestroy() {
        super.onDestroy()
        if (!isChangingConfigurations) exitProcess(0)
    }

    override fun onWebViewCreate(webView: WebView) {
        web = webView
        onBackPressedDispatcher.addCallback(this) {
            if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
        }
        webView.setBackgroundColor(getColor(R.color.start))
        webView.addJavascriptInterface(Shell(), "FlugpostShell")
        // This build is only for comparing, so chrome://inspect may look inside.
        WebView.setWebContentsDebuggingEnabled(true)
    }

    /**
     * Old versions of the WebView tell a page nothing about the bars, and newer ones each in their own way. So the page
     * asks this app, and the WebView itself hears nothing.
     */
    private fun readInsets(view: View, all: WindowInsetsCompat): WindowInsetsCompat {
        val bars = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = all.getInsets(WindowInsetsCompat.Type.ime()).bottom
        val density = resources.displayMetrics.density
        view.setPadding(0, 0, 0, keyboard)
        val next = listOf(bars.top, bars.right, if (keyboard > 0) 0 else bars.bottom, bars.left)
            .joinToString(" ") { (it / density).toString() }
        if (next != insets) {
            insets = next
            web?.evaluateJavascript("dispatchEvent(new Event('insets'))", null)
        }
        return WindowInsetsCompat.CONSUMED
    }

    /** What the page may ask for, see apps/web/src/app/shell.ts. */
    private inner class Shell {
        @JavascriptInterface
        fun insets(): String = insets

        @JavascriptInterface
        fun ready() {
            isReady = true
        }

        /** Dark symbols in the bars of Android where the page is light. */
        @JavascriptInterface
        fun bars(isDarkAbove: Boolean, isDarkBelow: Boolean, ground: String) = runOnUiThread {
            val color = runCatching { Color.parseColor(ground.trim()) }.getOrNull() ?: return@runOnUiThread
            window.setBackgroundDrawable(ColorDrawable(color))
            web?.setBackgroundColor(color)
            WindowCompat.getInsetsController(window, window.decorView).apply {
                isAppearanceLightStatusBars = isDarkAbove
                isAppearanceLightNavigationBars = isDarkBelow
            }
        }
    }
}
