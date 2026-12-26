import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

android {
    compileSdk = 37
    namespace = "io.github.pyrax.flugpost"
    defaultConfig {
        applicationId = "io.github.pyrax.flugpost"
        minSdk = 26
        // Android 17 wants a permission for the home network from apps that target it.
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        // Only a test may look into the page from outside.
        buildConfigField("boolean", "IS_TEST", "${System.getenv("FLUGPOST_TEST") == "yes"}")
    }
    // The same key every time, so that a new build installs over the last one. Without one it is the debug key.
    val keyFile = System.getenv("ANDROID_KEY_FILE")
    signingConfigs {
        if (keyFile != null) create("release") {
            storeFile = file(keyFile)
            storePassword = System.getenv("ANDROID_KEY_PASSWORD")
            keyAlias = "flugpost"
            keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {
        getByName("debug") {
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            signingConfig = signingConfigs.getByName(if (keyFile != null) "release" else "debug")
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    // The app itself is one large file, which Android can only read in place while it is not compressed. For a download
    // of half the size, Android unpacks it once, when it installs the app.
    packaging {
        jniLibs.useLegacyPackaging = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.appcompat:appcompat:1.8.0")
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.core:core:1.20.0")
    implementation("androidx.core:core-splashscreen:1.2.0")
    implementation("androidx.documentfile:documentfile:1.1.0")
    implementation("androidx.lifecycle:lifecycle-process:2.11.1")
    // Gemini Nano, see Ai.kt. The model itself belongs to Android.
    implementation("com.google.mlkit:genai-prompt:1.0.0")
    // With the older ones that it asks for, it fails at the end of a download, and Guava has known holes.
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    constraints { implementation("com.google.guava:guava:33.7.2-android") }
    // Messages of a server, see Push.kt. The second one asks the push service of Google when no other app does it, and
    // has nothing of Google inside.
    implementation("org.unifiedpush.android:connector:3.3.6")
    implementation("org.unifiedpush.android:embedded-fcm-distributor:3.1.0")
}

apply(from = file("tauri.build.gradle.kts"))
