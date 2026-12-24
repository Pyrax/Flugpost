package io.github.pyrax.flugpost

import android.Manifest
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.lynx.react.bridge.JavaOnlyArray
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewClient
import org.json.JSONArray
import java.lang.ref.WeakReference

class MainActivity : AppCompatActivity() {
    private lateinit var page: LynxView
    private var insets = mapOf("top" to 0.0, "bottom" to 0.0)
    private var isReady = false
    private var hasStarted = false

    /** When Home was laid out with the stories of the last time. */
    private var frontAt = 0L

    private var onFolder: ((String?) -> Unit)? = null
    private var onText: ((String?) -> Unit)? = null
    private var onAllowed: ((Boolean) -> Unit)? = null
    private var toSave: String? = null

    private val chooseFolder = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
        onFolder?.invoke(uri?.toString())
    }
    private val chooseFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        onText?.invoke(uri?.let { contentResolver.openInputStream(it)?.use { file -> file.readBytes().decodeToString() } })
    }
    private val chooseName = registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val text = toSave
        toSave = null
        if (uri != null && text != null) contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray()) }
    }
    private val askToNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { onAllowed?.invoke(it) }

    override fun onCreate(state: Bundle?) {
        val start = installSplashScreen()
        // The start picture stays until the first screen is there, but never for long.
        start.setKeepOnScreenCondition { !isReady && !isFrontThere() }
        // By itself it would fade slowly, with the finished page behind it.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) splashScreen.setOnExitAnimationListener { it.remove() }
        enableEdgeToEdge()
        // The page itself lies below the buttons of Android, so they need no gray ground.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        super.onCreate(state)
        current = WeakReference(this)

        page = Page.build(this)
        val frame = FrameLayout(this)
        frame.addView(page, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setContentView(frame)
        page.postDelayed({ isReady = true }, 4_000)

        val path = pathOf(intent)
        // A notification leads to its article, and Home would only flash up before it.
        val front = if (path.isEmpty()) Front.read(this) else ""
        if (front.isNotEmpty()) expectFront()
        // The first answer comes before anything is drawn. Known then, the bars of Android do not move the page later.
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, all ->
            readInsets(view, all)
            if (!hasStarted) {
                hasStarted = true
                Page.start(page, props() + mapOf("path" to path, "background" to false), front)
            }
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = send("back")
        })
    }

    private fun expectFront() {
        getSharedPreferences(Page.KEPT, MODE_PRIVATE).getString("flugpost:bars", null)?.let(::JSONArray)?.run {
            bars(getBoolean(0), getBoolean(1), getString(2))
        }
        page.addLynxViewClient(object : LynxViewClient() {
            override fun onFirstScreen() {
                frontAt = SystemClock.uptimeMillis()
            }
        })
    }

    /** The photos lie on the phone and need a moment. One that does not is no reason to wait. */
    private fun isFrontThere() =
        frontAt > 0 && (Pictures.areThere || SystemClock.uptimeMillis() - frontAt > 250)

    private fun props() = Page.surroundings(this) + mapOf("insets" to insets)

    private fun readInsets(view: View, all: WindowInsetsCompat) {
        val bars = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = all.getInsets(WindowInsetsCompat.Type.ime()).bottom
        val density = resources.displayMetrics.density.toDouble()
        view.setPadding(bars.left, 0, bars.right, keyboard)
        val next = mapOf("top" to bars.top / density, "bottom" to if (keyboard > 0) 0.0 else bars.bottom / density)
        if (next == insets) return
        insets = next
        tell()
    }

    private fun tell() {
        if (!hasStarted) return
        page.updateGlobalProps(props())
        send("surroundings")
    }

    private fun send(event: String, vararg values: Any?) = page.sendGlobalEvent(event, JavaOnlyArray.of(*values))

    override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        tell()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        pathOf(intent).takeIf { it.isNotEmpty() }?.let { send("open", it) }
    }

    override fun onResume() {
        super.onResume()
        isVisible = true
        page.onEnterForeground()
        send("resume")
    }

    override fun onPause() {
        isVisible = false
        send("pause")
        page.onEnterBackground()
        super.onPause()
    }

    override fun onDestroy() {
        page.destroy()
        super.onDestroy()
    }

    /** Where to go: a notification names its place, a server its address, a website is a feed to add. */
    private fun pathOf(intent: Intent): String {
        intent.getStringExtra(PATH)?.let { return it }
        val shared = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let { ADDRESS.find(it)?.value }
            Intent.ACTION_VIEW ->
                if (intent.data?.scheme == "flugpost") return intent.dataString.orEmpty() else intent.dataString
            else -> null
        }
        return shared?.let { "add:$it" }.orEmpty()
    }

    fun ready() = runOnUiThread {
        isReady = true
        // The page hears nothing before it is there.
        tell()
    }

    /** Dark symbols in the bars of Android where the page is light. */
    fun bars(isDarkAbove: Boolean, isDarkBelow: Boolean, ground: String) = runOnUiThread {
        window.setBackgroundDrawable(ColorDrawable(Color.parseColor(ground)))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = isDarkAbove
            isAppearanceLightNavigationBars = isDarkBelow
        }
    }

    fun pickFolder(done: (String?) -> Unit) = runOnUiThread {
        onFolder = done
        chooseFolder.launch(null)
    }

    fun pickText(done: (String?) -> Unit) = runOnUiThread {
        onText = done
        chooseFile.launch(arrayOf("*/*"))
    }

    fun saveText(name: String, text: String) = runOnUiThread {
        toSave = text
        chooseName.launch(name)
    }

    fun allowNotes(done: (Boolean) -> Unit) = runOnUiThread {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || Notes.mayShow(this)) {
            done(Notes.mayShow(this))
        } else {
            onAllowed = done
            askToNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    fun openLink(address: String) = runOnUiThread {
        val uri = Uri.parse(address)
        if (uri.scheme in listOf("http", "https", "mailto", "obsidian")) {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        }
    }

    fun share(text: String) = runOnUiThread {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        startActivity(Intent.createChooser(send, null))
    }

    fun leave() = runOnUiThread { moveTaskToBack(true) }

    companion object {
        const val PATH = "path"
        private val ADDRESS = Regex("https?://\\S+")

        @Volatile
        var isVisible = false
            private set
        private var current = WeakReference<MainActivity>(null)
        fun get(): MainActivity? = current.get()
    }
}
