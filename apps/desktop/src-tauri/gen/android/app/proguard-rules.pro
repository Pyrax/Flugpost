# The page calls these by their names.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# Rust looks for these names, see src/background.rs.
-keep class io.github.pyrax.flugpost.Engine {
    native <methods>;
}
# WorkManager and its database make these by their names. Their own rules keep the classes, but not how to make one.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
-keep class * extends androidx.work.ListenableWorker {
    <init>(android.content.Context, androidx.work.WorkerParameters);
}
