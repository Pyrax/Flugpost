plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "io.github.pyrax.flugpost"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.pyrax.flugpost"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        // x86_64 is only for emulators, see the "emulator" build below.
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }

    // A release is signed with the key from the environment, see docs/releasing.md. Without one the debug key of this
    // computer lets anyone build and install the app.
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
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName(if (keyFile != null) "release" else "debug")
        }
        create("emulator") {
            initWith(getByName("release"))
            matchingFallbacks += "release"
            ndk { abiFilters += "x86_64" }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The screens and the engine, built by "pnpm --filter @flugpost/phone build".
    sourceSets["main"].assets.srcDir("../../dist")

    packaging { resources.excludes += "META-INF/*.kotlin_module" }
}

kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 } }

dependencies {
    val lynx = "4.3.0"
    implementation("org.lynxsdk.lynx:lynx:$lynx")
    implementation("org.lynxsdk.lynx:lynx-jssdk:$lynx")
    implementation("org.lynxsdk.lynx:lynx-trace:$lynx")
    implementation("org.lynxsdk.lynx:primjs:$lynx")
    implementation("org.lynxsdk.lynx:lynx-service-image:$lynx")
    implementation("org.lynxsdk.lynx:lynx-service-log:$lynx")
    implementation("org.lynxsdk.lynx:xelement-input:$lynx")
    implementation("org.lynxsdk.lynx:xelement-refresh:$lynx")
    implementation("org.lynxsdk.lynx:xelement-svg:$lynx")

    val fresco = "2.3.0"
    implementation("com.facebook.fresco:fresco:$fresco")
    implementation("com.facebook.fresco:animated-gif:$fresco")
    implementation("com.facebook.fresco:animated-webp:$fresco")
    implementation("com.facebook.fresco:webpsupport:$fresco")
    implementation("com.facebook.fresco:animated-base:$fresco")

    implementation("androidx.activity:activity-ktx:1.11.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.documentfile:documentfile:1.1.0")
    implementation("androidx.sqlite:sqlite-bundled:2.6.1")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
