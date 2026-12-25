package io.github.pyrax.flugpost

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.activity.addCallback
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewOutcomeReceiver
import androidx.webkit.WebViewStartUpConfig
import androidx.webkit.WebViewStartUpResult
import androidx.webkit.WebViewStartupException
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import kotlin.system.exitProcess
import kotlin.time.Duration.Companion.hours

/** The window around the web app. What else Android does for the page is in Phone.kt. */
class MainActivity : TauriActivity() {
    private var web: WebView? = null
    private val fullScreen = FullScreen(this)

    @Volatile private var insets = "0 0 0 0"

    /** Where the page has to go at the start, see Arrival.kt. Empty means nowhere, and null that it has asked. */
    @Volatile private var path: String? = ""

    /** The page is at work. */
    @Volatile private var hasPage = false

    /** Lies over the page until its first screen is there. */
    private var cover: View? = null

    var isVisible = false
        private set

    /** A notification or another app has just opened this window. */
    private var isCalled = false

    override fun onCreate(savedInstanceState: Bundle?) {
        startWebView()
        // The first thing that a window draws holds up the web view, so Android's own start picture stays until then.
        installSplashScreen().setKeepOnScreenCondition { !hasPage }
        // The same picture lies in here already. By default it would fade out first, and the mark would blink.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) splashScreen.setOnExitAnimationListener { it.remove() }
        // The symbols of Android are light on the start picture. Later the page chooses their color.
        WindowCompat.enableEdgeToEdge(window)
        colorBars(false, false)
        // The page itself lies below the buttons of Android, so they need no gray ground.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        super.onCreate(savedInstanceState)
        path = savedInstanceState?.let(::placeBefore) ?: Arrival.of(intent).also { isCalled = it.isNotEmpty() }
        current = WeakReference(this)
        RefreshJob.finish()
        RefreshJob.schedule(this)

        val frame = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, all -> readInsets(view, all) }
        addCover()
        thread { Shortcuts.offer(applicationContext) }
    }

    private fun colorBars(isDarkAbove: Boolean, isDarkBelow: Boolean) =
        WindowCompat.getInsetsController(window, window.decorView).let {
            it.isAppearanceLightStatusBars = isDarkAbove
            it.isAppearanceLightNavigationBars = isDarkBelow
        }

    /** The web view takes the longest to start, so it begins beside everything else that the app loads. */
    private fun startWebView() {
        val config = WebViewStartUpConfig.Builder(Executors.newSingleThreadExecutor()).build()
        val nobody = object : WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException> {
            override fun onResult(result: WebViewStartUpResult) = Unit
            // The page needs the web view anyway, and then the same problem shows up there.
            override fun onError(error: WebViewStartupException) = Unit
        }
        WebViewCompat.startUpWebView(applicationContext, config, nobody)
    }

    /**
     * Android takes its start picture away with the first thing that this window draws, and a page has nothing to show
     * by then. So the same picture goes on in here. The page can work below it, and it never stays for long.
     */
    private fun addCover() {
        // The size in which Android draws the icon of a start picture.
        val size = (288 * resources.displayMetrics.density).toInt()
        val mark = ImageView(this).apply { setImageResource(R.drawable.ic_mark) }
        val picture = FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.start))
            isClickable = true
            addView(mark, FrameLayout.LayoutParams(size, size, Gravity.CENTER))
        }
        val everything = ViewGroup.LayoutParams.MATCH_PARENT
        (window.decorView as ViewGroup).addView(picture, FrameLayout.LayoutParams(everything, everything))
        picture.postDelayed({
            hasPage = true
            removeCover()
        }, 8_000)
        cover = picture
    }

    private fun removeCover() {
        val picture = cover ?: return
        cover = null
        picture.animate().alpha(0f).setDuration(150).withEndAction {
            (picture.parent as? ViewGroup)?.removeView(picture)
        }
    }

    /**
     * The first screen is left like every other app, which stays ready in the background. Closing the window instead
     * would leave Tauri without one, and the next start would show nothing.
     */
    override val handleBackNavigation = false

    override fun onResume() {
        super.onResume()
        isVisible = true
        RefreshJob.finish()
        // Whoever opens the app sees by themselves what is new. Behind one notification, others may still be of use.
        if (isCalled) isCalled = false else Notes.clear(this)
        ReadingService.showAgain(this)
    }

    override fun onSaveInstanceState(state: Bundle) {
        super.onSaveInstanceState(state)
        val place = web?.url?.substringAfter('#', "")?.takeIf { it.startsWith("/") } ?: return
        state.putString(PLACE, "#$place")
        state.putLong(TIME, System.currentTimeMillis())
    }

    /**
     * Android may have ended the app in the background, and whoever comes back soon finds the same article. After a
     * longer time the news on Home are worth more.
     */
    private fun placeBefore(state: Bundle): String {
        val age = System.currentTimeMillis() - state.getLong(TIME)
        return if (age in 0..1.hours.inWholeMilliseconds) state.getString(PLACE).orEmpty() else ""
    }

    /** The web view asks for the size of text only at its start. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        web?.settings?.textZoom = (newConfig.fontScale * 100).toInt()
        // The page measures its letters too.
        tell("insets")
    }

    override fun onPause() {
        isVisible = false
        timesAway++
        super.onPause()
        // Tauri has just told the web view to stop what it can. A podcast goes on.
        if (!Sound.isPaused) web?.onResume()
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!isChangingConfigurations) exitProcess(0)
        // Android makes this window anew, with a page and an engine of its own. That page knows nothing of what is heard.
        Voice.stop()
        Sound.end()
        web?.destroy()
        web = null
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val next = Arrival.of(intent)
        if (next.isEmpty()) return
        isCalled = true
        // Plugins can call the shell too. A script that comes from here only runs in the page itself, so no plugin
        // sees the key of a server.
        if (path != null) path = next else tell("arrival", next)
    }

    /** The page asks from a thread of its own. */
    @Volatile private var isWaking = false

    /**
     * About a minute after nobody sees or hears the page any more, the web view puts it to sleep, and then no button of
     * Android reaches it. When it is shown for a moment, it stays awake for as long again. The page asks whether that is
     * why it is visible.
     */
    fun wake() {
        val page = web ?: return
        if (isWaking || page.windowVisibility == View.VISIBLE) return
        isWaking = true
        page.onResume()
        page.dispatchWindowVisibilityChanged(View.VISIBLE)
        page.postDelayed({
            isWaking = false
            if (page !== web) return@postDelayed
            page.dispatchWindowVisibilityChanged(View.GONE)
            // Someone may have come back in the meantime, and the page has not heard of it.
            if (page.windowVisibility == View.VISIBLE) page.dispatchWindowVisibilityChanged(View.VISIBLE)
        }, 500)
    }

    /** Lets something happen in the page. It hears the detail as text. */
    fun tell(event: String, detail: String = "") {
        web?.evaluateJavascript("dispatchEvent(new CustomEvent('$event', { detail: ${JSONObject.quote(detail)} }))", null)
    }

    override fun onWebViewCreate(webView: WebView) {
        web = webView
        onBackPressedDispatcher.addCallback(this) {
            if (fullScreen.leave()) return@addCallback
            // The web view itself would skip every place that nobody has touched yet, such as Home behind an article
            // from a notification. The page counts its steps, see apps/web/src/app/router.ts.
            webView.evaluateJavascript("window.stepBack?.()") { if (it != "true") moveTaskToBack(true) }
        }
        webView.setBackgroundColor(getColor(R.color.start))
        webView.addJavascriptInterface(Shell(), "FlugpostShell")
        WebView.setWebContentsDebuggingEnabled(BuildConfig.IS_TEST)
        if (isTooOld(webView)) {
            // Otherwise the start picture of Android would wait for the page.
            hasPage = true
            askForUpdate(this)
        }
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
        val next = listOf(bars.top, bars.right, if (keyboard > 0) 0 else bars.bottom, bars.left, keyboard)
            .joinToString(" ") { (it / density).toString() }
        if (next != insets) {
            insets = next
            tell("insets")
        }
        return WindowInsetsCompat.CONSUMED
    }

    /**
     * What the page asks for before it draws anything, see apps/web/src/app/shell.ts. Frames inside the page, such as
     * plugins, can call it too, so everything with more power belongs into Phone.kt.
     */
    private inner class Shell {
        /** The first thing that the page asks for. */
        @JavascriptInterface
        fun insets(): String = insets.also { hasPage = true }

        @JavascriptInterface
        fun takePath(): String = path.orEmpty().also { path = null }

        @JavascriptInterface
        fun isWaking(): Boolean = isWaking

        @JavascriptInterface
        fun ready() = runOnUiThread {
            web?.let(fullScreen::replaceIn)
            if (cover == null) return@runOnUiThread
            // What the page knows is not yet what it shows. Android says when that is drawn.
            val isDrawn = object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) = removeCover()
            }
            web?.postVisualStateCallback(0, isDrawn)
        }

        /** Dark symbols in the bars of Android where the page is light. */
        @JavascriptInterface
        fun bars(isDarkAbove: Boolean, isDarkBelow: Boolean, ground: String) = runOnUiThread {
            val color = runCatching { Color.parseColor(ground.trim()) }.getOrNull() ?: return@runOnUiThread
            window.setBackgroundDrawable(ColorDrawable(color))
            web?.setBackgroundColor(color)
            colorBars(isDarkAbove, isDarkBelow)
        }
    }

    companion object {
        private const val PLACE = "place"
        private const val TIME = "time"

        var current: WeakReference<MainActivity>? = null
            private set

        /** How often the app has left the screen. */
        @Volatile var timesAway = 0
            private set
    }
}
