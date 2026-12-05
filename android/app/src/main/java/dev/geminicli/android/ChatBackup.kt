package dev.geminicli.android

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Google Drive app-data backup for chat history.
 *
 * The backup lives in the hidden appDataFolder, so it is tied to the signed-in
 * Google account without appearing in the user's normal Drive.
 */
object ChatBackup {
    private const val TAG = "GeminiBackup"
    private const val FILE_NAME = "gemini-chats.json"
    private const val DRIVE = "https://www.googleapis.com/drive/v3"
    private const val UPLOAD = "https://www.googleapis.com/upload/drive/v3"

    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "gemini-chat-backup").apply { isDaemon = true }
    }
    private val scheduled = AtomicBoolean(false)

    fun schedule(context: Context) {
        val app = context.applicationContext
        if (!GoogleSessionStore.isSignedIn(app)) return
        if (!scheduled.compareAndSet(false, true)) return
        worker.execute {
            try {
                Thread.sleep(1500)
                upload(app)
            } catch (error: Exception) {
                Log.w(TAG, "Backup failed", error)
            } finally {
                scheduled.set(false)
            }
        }
    }

    /** Java-friendly backup that returns whether the upload succeeded. */
    fun backupNow(context: Context): Boolean = runCatching {
        upload(context.applicationContext)
    }.isSuccess

    /** Java-friendly restore that throws instead of exposing kotlin.Result. */
    fun restoreCount(context: Context): Int = restore(context).getOrThrow()

    /** Downloads the account backup and merges it with local chats. */
    fun restore(context: Context): Result<Int> = runCatching {
        val app = context.applicationContext
        val token = GoogleSessionStore.accessToken(app)
            ?: throw IllegalStateException("Sign in with Google to restore chats")
        val fileId = findFile(token) ?: return@runCatching 0
        val raw = get("$DRIVE/files/$fileId?alt=media", token)
        ChatStore.mergeRemote(app, raw)
    }

    private fun upload(context: Context) {
        if (!GoogleSessionStore.isSignedIn(context)) return
        val token = GoogleSessionStore.accessToken(context)
            ?: throw IllegalStateException("Google session expired")
        val payload = ChatStore.export(context).toByteArray(Charsets.UTF_8)
        val existing = findFile(token)
        if (existing == null) {
            createFile(token, payload)
        } else {
            updateFile(token, existing, payload)
        }
    }

    private fun findFile(token: String): String? {
        val query = URLEncoder.encode("name='$FILE_NAME' and trashed=false", "UTF-8")
        val raw = get(
            "$DRIVE/files?spaces=appDataFolder&q=$query&fields=files(id,modifiedTime)&pageSize=1",
            token,
        )
        val files = JSONObject(raw).optJSONArray("files") ?: return null
        return files.optJSONObject(0)?.optString("id")?.takeIf { it.isNotBlank() }
    }

    private fun createFile(token: String, payload: ByteArray) {
        val boundary = "gemini-chat-" + System.nanoTime()
        val metadata = JSONObject().apply {
            put("name", FILE_NAME)
            put("parents", org.json.JSONArray().put("appDataFolder"))
            put("mimeType", "application/json")
        }.toString()
        val body = buildList {
            add("--$boundary\r\n")
            add("Content-Type: application/json; charset=UTF-8\r\n\r\n")
            add(metadata)
            add("\r\n--$boundary\r\n")
            add("Content-Type: application/json\r\n\r\n")
            add(String(payload, Charsets.UTF_8))
            add("\r\n--$boundary--\r\n")
        }.joinToString("").toByteArray(Charsets.UTF_8)
        request(
            "$UPLOAD/files?uploadType=multipart&fields=id",
            token,
            "POST",
            "multipart/related; boundary=$boundary",
            body,
        )
    }

    private fun updateFile(token: String, id: String, payload: ByteArray) {
        request(
            "$UPLOAD/files/$id?uploadType=media&fields=id",
            token,
            "PATCH",
            "application/json",
            payload,
        )
    }

    private fun get(url: String, token: String): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            setRequestProperty("Authorization", "Bearer $token")
            connectTimeout = 15000
            readTimeout = 30000
        }
        val stream = if (connection.responseCode in 200..299) {
            connection.inputStream
        } else {
            connection.errorStream
        }
        val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        if (connection.responseCode !in 200..299) {
            throw IllegalStateException("Drive ${connection.responseCode}: $body")
        }
        return body
    }

    private fun request(
        url: String,
        token: String,
        method: String,
        contentType: String,
        body: ByteArray,
    ): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            doOutput = true
            connectTimeout = 15000
            readTimeout = 30000
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Content-Type", contentType)
        }
        connection.outputStream.use { output: OutputStream -> output.write(body) }
        val stream = if (connection.responseCode in 200..299) {
            connection.inputStream
        } else {
            connection.errorStream
        }
        val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        if (connection.responseCode !in 200..299) {
            throw IllegalStateException("Drive ${connection.responseCode}: $response")
        }
        return response
    }
}
