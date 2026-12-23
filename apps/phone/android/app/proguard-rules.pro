# Lynx finds these by name.
-keepclassmembers class * extends com.lynx.jsbridge.LynxModule { @com.lynx.jsbridge.LynxMethod <methods>; }
-keep class com.lynx.** { *; }
-dontwarn com.lynx.**
-dontwarn com.facebook.**

# The view for pulling down knows how to work with a library that the app does not contain.
-dontwarn com.google.android.material.appbar.**
