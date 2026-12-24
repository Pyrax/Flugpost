package io.github.pyrax.flugpost

/** What the engine needs while the app has no window, see src/background.rs. Each of these waits for its answer. */
object Engine {
    init {
        System.loadLibrary("flugpost_lib")
    }

    /** A file of the web app. */
    @JvmStatic
    external fun asset(path: String): ByteArray?

    @JvmStatic
    external fun open(database: String)

    @JvmStatic
    external fun all(sql: String, params: String): String

    @JvmStatic
    external fun batch(statements: String)

    @JvmStatic
    external fun fetch(request: String): String
}
