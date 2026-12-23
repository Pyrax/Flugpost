package io.github.pyrax.flugpost

import android.content.Context
import androidx.sqlite.SQLITE_DATA_FLOAT
import androidx.sqlite.SQLITE_DATA_INTEGER
import androidx.sqlite.SQLITE_DATA_NULL
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.execSQL
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** SQLite for the engine. Its own copy, because the one of Android is often too old for the search. */
object Database {
    /** One thread, so statements run in the order in which the engine asked for them. */
    val thread: ExecutorService = Executors.newSingleThreadExecutor()
    private var connection: SQLiteConnection? = null

    private fun open(context: Context): SQLiteConnection = connection ?: run {
        val file = context.getDatabasePath("flugpost.db")
        file.parentFile?.mkdirs()
        BundledSQLiteDriver().open(file.path).also {
            it.execSQL("PRAGMA journal_mode = WAL")
            it.execSQL("PRAGMA synchronous = NORMAL")
            it.execSQL("PRAGMA foreign_keys = ON")
            connection = it
        }
    }

    fun all(context: Context, sql: String, params: JSONArray): JSONArray {
        val rows = JSONArray()
        open(context).prepare(sql).use { statement ->
            bind(statement, params)
            while (statement.step()) {
                val row = JSONObject()
                for (index in 0 until statement.getColumnCount()) {
                    row.put(statement.getColumnName(index), read(statement, index))
                }
                rows.put(row)
            }
        }
        return rows
    }

    fun batch(context: Context, statements: JSONArray) {
        val db = open(context)
        db.execSQL("BEGIN IMMEDIATE")
        try {
            for (index in 0 until statements.length()) {
                val entry = statements.getJSONObject(index)
                db.prepare(entry.getString("sql")).use { statement ->
                    bind(statement, entry.optJSONArray("params") ?: JSONArray())
                    while (statement.step()) Unit
                }
            }
            db.execSQL("COMMIT")
        } catch (error: Throwable) {
            db.execSQL("ROLLBACK")
            throw error
        }
    }

    private fun bind(statement: SQLiteStatement, params: JSONArray) {
        for (index in 0 until params.length()) {
            when (val value = params.get(index)) {
                JSONObject.NULL -> statement.bindNull(index + 1)
                is Int -> statement.bindLong(index + 1, value.toLong())
                is Long -> statement.bindLong(index + 1, value)
                is Double -> statement.bindDouble(index + 1, value)
                is Boolean -> statement.bindLong(index + 1, if (value) 1 else 0)
                else -> statement.bindText(index + 1, value.toString())
            }
        }
    }

    private fun read(statement: SQLiteStatement, index: Int): Any = when (statement.getColumnType(index)) {
        SQLITE_DATA_NULL -> JSONObject.NULL
        SQLITE_DATA_INTEGER -> statement.getLong(index)
        SQLITE_DATA_FLOAT -> statement.getDouble(index)
        else -> statement.getText(index)
    }
}
