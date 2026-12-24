# The page calls these by their names.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# Rust looks for these names, see src/background.rs.
-keep class io.github.pyrax.flugpost.Engine {
    native <methods>;
}
# ML Kit makes these by their names. Without this rule every phone looks as if it had no AI.
-keep class * implements com.google.firebase.components.ComponentRegistrar {
    <init>();
}
