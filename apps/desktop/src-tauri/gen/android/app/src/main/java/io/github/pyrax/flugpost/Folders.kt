package io.github.pyrax.flugpost

import android.content.Context
import android.database.ContentObserver
import android.database.Cursor
import android.net.Uri
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import androidx.documentfile.provider.DocumentFile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Files in a folder the person chose, such as an Obsidian vault. Android gives access to that folder alone. */
object Folders {
    private class Entry(val uri: Uri, val name: String, val isFolder: Boolean)

    private fun root(context: Context, folder: String): Uri =
        DocumentFile.fromTreeUri(context, Uri.parse(folder))?.takeIf { it.canWrite() }?.uri
            ?: error("Choose this folder with the button again.")

    private fun parts(path: String) = path.split('/').filter { it.isNotEmpty() && it != "." && it != ".." }

    /** Asks once for everything in a folder. DocumentFile asks again for the name of each file, which takes long in a large vault. */
    private fun entries(context: Context, place: Uri): List<Entry> {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(place, DocumentsContract.getDocumentId(place))
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        val end = SystemClock.elapsedRealtime() + 20_000
        while (true) {
            val rows = context.contentResolver.query(children, columns, null, null, null) ?: error(CLOSED)
            rows.use {
                if (!isLoading(it)) return List(it.count) { index ->
                    it.moveToPosition(index)
                    val uri = DocumentsContract.buildDocumentUriUsingTree(place, it.getString(0))
                    Entry(uri, it.getString(1).orEmpty(), it.getString(2) == Document.MIME_TYPE_DIR)
                }
                // Without all of them, a file that is there already would be written over.
                if (SystemClock.elapsedRealtime() > end) error("This folder is still loading.")
                waitFor(it)
            }
        }
    }

    /** A cloud answers with what it knows and loads the rest meanwhile, as long as someone holds its answer. */
    private fun isLoading(rows: Cursor) = rows.extras?.getBoolean(DocumentsContract.EXTRA_LOADING) == true

    private fun waitFor(rows: Cursor) {
        val change = CountDownLatch(1)
        val observer = object : ContentObserver(null) {
            override fun onChange(selfChange: Boolean) = change.countDown()
        }
        rows.registerContentObserver(observer)
        change.await(4, TimeUnit.SECONDS)
        rows.unregisterContentObserver(observer)
    }

    /** The storage of Android takes "articles" and "Articles" for the same folder. */
    private fun find(context: Context, place: Uri, name: String): Entry? {
        val all = entries(context, place)
        return all.firstOrNull { it.name == name } ?: all.firstOrNull { it.name.equals(name, ignoreCase = true) }
    }

    fun read(context: Context, folder: String, path: String): String? {
        val file = parts(path).fold(root(context, folder)) { place, name -> find(context, place, name)?.uri ?: return null }
        return context.contentResolver.openInputStream(file)?.use { it.readBytes().decodeToString() }
    }

    fun write(context: Context, folder: String, path: String, content: String) {
        val files = context.contentResolver
        fun make(place: Uri, type: String, name: String) =
            DocumentsContract.createDocument(files, place, type, name) ?: error(CLOSED)

        val parts = parts(path)
        val place = parts.dropLast(1).fold(root(context, folder)) { parent, name ->
            find(context, parent, name)?.takeIf { it.isFolder }?.uri ?: make(parent, Document.MIME_TYPE_DIR, name)
        }
        val name = parts.last()
        // With a known type Android would add an ending of its own to the name.
        val file = find(context, place, name)?.uri ?: make(place, "application/octet-stream", name)
        files.openOutputStream(file, "wt")?.use { it.write(content.toByteArray()) }
    }

    fun list(context: Context, folder: String): List<String> {
        fun walk(place: Uri, prefix: String): List<String> = entries(context, place).flatMap {
            if (it.isFolder) walk(it.uri, "$prefix${it.name}/") else listOf(prefix + it.name)
        }
        return walk(root(context, folder), "")
    }

    private const val CLOSED = "This folder cannot be written to."
}
