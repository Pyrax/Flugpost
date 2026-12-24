package io.github.pyrax.flugpost

import android.content.Context
import android.content.res.Configuration
import android.provider.Settings
import android.text.format.DateFormat
import com.lynx.tasm.LynxLoadMeta
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.tasm.TemplateBundle
import com.lynx.tasm.TemplateBundleOption
import com.lynx.tasm.TemplateData
import com.lynx.xelement.input.LynxUIInput
import com.lynx.xelement.input.LynxUIInputShadowNode
import com.lynx.xelement.input.LynxUITextArea
import com.lynx.xelement.input.LynxUITextAreaShadowNode
import com.lynx.xelement.refresh.LynxUIRefresh
import com.lynx.xelement.refresh.LynxUIRefreshHeader
import com.lynx.xelement.refresh.LynxUIRefreshShadowNode
import com.lynx.xelement.svg.LynxUISVG
import com.lynx.tasm.behavior.Behavior
import com.lynx.tasm.behavior.LynxContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormatSymbols
import java.text.DecimalFormatSymbols
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.Future

/** The page with all screens and the engine. The app shows it, and the background work runs it without showing it. */
object Page {
    const val KEPT = "page"
    private const val BUNDLE = "main.lynx.bundle"
    private val files = Executors.newSingleThreadExecutor()

    private lateinit var bundle: Future<TemplateBundle>

    /** Reads the file with all screens while Android is still preparing the window. */
    fun prepare(context: Context) {
        val options = TemplateBundleOption.Builder().setUrl(BUNDLE).setContextPoolSize(1).build()
        bundle = files.submit<TemplateBundle> {
            TemplateBundle.fromTemplate(context.assets.open(BUNDLE).use { it.readBytes() }, options)
        }
    }

    fun build(context: Context): LynxView = LynxViewBuilder().apply {
        // The first start compiles the engine and keeps the result for the next ones.
        setEnableUserBytecode(true)
        setBytecodeSourceUrl(BUNDLE)
        addBehaviors(
            listOf(
                object : Behavior("input") {
                    override fun createUI(context: LynxContext) = LynxUIInput(context)
                    override fun createShadowNode() = LynxUIInputShadowNode()
                },
                object : Behavior("textarea") {
                    override fun createUI(context: LynxContext) = LynxUITextArea(context)
                    override fun createShadowNode() = LynxUITextAreaShadowNode()
                },
                object : Behavior("refresh") {
                    override fun createUI(context: LynxContext) = LynxUIRefresh(context)
                    override fun createShadowNode() = LynxUIRefreshShadowNode()
                },
                object : Behavior("refresh-header") {
                    override fun createUI(context: LynxContext) = LynxUIRefreshHeader(context)
                },
                object : Behavior("svg") {
                    override fun createUI(context: LynxContext) = LynxUISVG(context)
                },
            ),
        )
    }.build(context).apply {
        // With a keyboard, Android would lay a grey veil over the whole page to show that it has the focus.
        defaultFocusHighlightEnabled = false
    }

    /** Draws the first screen right away, on this thread. `front` is what it shows until the engine is there. */
    fun start(view: LynxView, props: Map<String, Any>, front: String = "") {
        view.updateGlobalProps(props)
        val page = LynxLoadMeta.Builder().apply {
            setUrl(BUNDLE)
            setTemplateBundle(bundle.get())
            setInitialData(TemplateData.fromMap(mapOf("front" to front)))
        }
        view.loadTemplate(page.build())
    }

    fun isDark(context: Context) =
        context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    /** What the page needs to know about the phone. Lynx has no Intl, so the way to write dates comes from here. */
    fun surroundings(context: Context): Map<String, Any> {
        val config = context.resources.configuration
        val region = config.locales[0]
        val locale = Locale.Builder().setLanguage("en").setRegion(region.country).build()
        val names = DateFormatSymbols.getInstance(locale)
        val clock = if (DateFormat.is24HourFormat(context)) "HH:mm" else "h:mm a"
        fun pattern(skeleton: String) = DateFormat.getBestDateTimePattern(locale, skeleton)
        val dates = JSONObject()
            .put("clock", clock)
            .put("day", pattern("dMMM"))
            .put("year", pattern("dMMMyyyy"))
            .put("date", pattern("EEEEdMMMM"))
            .put("long", pattern("dMMMMyyyy"))
            .put("months", JSONArray(names.months.take(12)))
            .put("shortMonths", JSONArray(names.shortMonths.take(12)))
            .put("weekdays", JSONArray(names.weekdays.drop(1)))
            .put("shortWeekdays", JSONArray(names.shortWeekdays.drop(1)))
        return mapOf(
            "dark" to isDark(context),
            "fontScale" to config.fontScale.toDouble(),
            "still" to (Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f),
            "language" to region.language,
            "region" to region.country,
            "timeZone" to java.util.TimeZone.getDefault().id,
            "dates" to dates.toString(),
            "group" to DecimalFormatSymbols.getInstance(locale).groupingSeparator.toString(),
            "kept" to JSONObject(context.getSharedPreferences(KEPT, Context.MODE_PRIVATE).all).toString(),
        )
    }
}
