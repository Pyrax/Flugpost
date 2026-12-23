package io.github.pyrax.flugpost

import android.content.Context
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import org.json.JSONArray

/** Files in a folder the person chose, such as an Obsidian vault. Android gives access to that folder alone. */
object Folders {
    private fun root(context: Context, folder: String): DocumentFile =
        DocumentFile.fromTreeUri(context, Uri.parse(folder))?.takeIf { it.canWrite() }
            ?: error("Choose this folder with the button again.")

    private fun parts(path: String) = path.split('/').filter { it.isNotEmpty() && it != "." && it != ".." }

    private fun find(context: Context, folder: String, path: String): DocumentFile? =
        parts(path).fold(root(context, folder) as DocumentFile?) { place, name -> place?.findFile(name) }

    fun read(context: Context, folder: String, path: String): String? {
        val file = find(context, folder, path) ?: return null
        return context.contentResolver.openInputStream(file.uri)?.use { it.readBytes().decodeToString() }
    }

    fun write(context: Context, folder: String, path: String, content: String) {
        val parts = parts(path)
        val place = parts.dropLast(1).fold(root(context, folder)) { parent, name ->
            parent.findFile(name)?.takeIf { it.isDirectory } ?: parent.createDirectory(name) ?: error("This folder cannot be written to.")
        }
        val name = parts.last()
        // With a known type Android would add an ending of its own to the name.
        val file = place.findFile(name) ?: place.createFile("application/octet-stream", name) ?: error("This folder cannot be written to.")
        context.contentResolver.openOutputStream(file.uri, "wt")?.use { it.write(content.toByteArray()) }
    }

    fun list(context: Context, folder: String): JSONArray {
        val found = JSONArray()
        fun walk(place: DocumentFile, prefix: String) {
            for (entry in place.listFiles()) {
                val name = entry.name ?: continue
                if (entry.isDirectory) walk(entry, "$prefix$name/") else found.put("$prefix$name")
            }
        }
        walk(root(context, folder), "")
        return found
    }
}
