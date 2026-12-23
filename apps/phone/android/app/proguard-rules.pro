# Lynx finds these by name.
-keepclassmembers class * extends com.lynx.jsbridge.LynxModule { @com.lynx.jsbridge.LynxMethod <methods>; }
-keep class com.lynx.** { *; }
-dontwarn com.lynx.**
-dontwarn com.facebook.**
