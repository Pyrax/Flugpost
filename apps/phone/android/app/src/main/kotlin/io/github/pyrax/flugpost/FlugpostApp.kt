package io.github.pyrax.flugpost

import android.app.Application
import android.graphics.Typeface
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.core.ImagePipelineConfig
import com.facebook.imagepipeline.memory.PoolConfig
import com.facebook.imagepipeline.memory.PoolFactory
import com.facebook.imagepipeline.nativecode.ImagePipelineNativeLoader
import com.lynx.service.image.LynxImageService
import com.lynx.service.log.LynxLogService
import com.lynx.tasm.LynxEnv
import com.lynx.tasm.behavior.shadow.text.TypefaceCache
import com.lynx.tasm.service.LynxServiceCenter
import kotlin.concurrent.thread

class FlugpostApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val pictures = ImagePipelineConfig.newBuilder(this)
            .setPoolFactory(PoolFactory(PoolConfig.newBuilder().build()))
            .setDownsampleEnabled(true)
            .setRequestListeners(setOf(Pictures))
            .build()
        Fresco.initialize(this, pictures)
        LynxServiceCenter.inst().registerService(LynxImageService.getInstance())
        LynxServiceCenter.inst().registerService(LynxLogService)
        LynxEnv.inst().init(this, null, null, null)
        LynxEnv.inst().registerModule("Flugpost", NativeModule::class.java)
        Page.prepare(this)
        // The first photo would otherwise wait for its decoder.
        thread { ImagePipelineNativeLoader.load() }
        // The styles name a font like its file, such as "airship-head".
        val fonts = assets.list("fonts").orEmpty().toSet()
        TypefaceCache.addLazyProvider { name, _ ->
            if ("$name.ttf" in fonts) Typeface.createFromAsset(assets, "fonts/$name.ttf") else null
        }
        Notes.prepare(this)
        RefreshWorker.schedule(this)
    }
}
