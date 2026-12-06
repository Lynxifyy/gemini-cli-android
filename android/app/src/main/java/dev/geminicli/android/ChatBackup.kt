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
 * Google Drive app-data backup for chats and the linked GitHub identity.
 *
 * The files live in the hidden appDataFolder, so they are tied to the signed-in
 * Google account and restore after signing in once on another device.
 */
object ChatBackup {
    private const val TAG = "GeminiBackup"
    private const val CHAT_FILE = "gemini-chats.json"
    private const val ACCOUNT_FILE = "gemini-account.json"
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

    /** Removes the linked GitHub identity from the account backup. */
    fun clearAccount(context: Context) {
        val app = context.applicationContext
        val cached = GoogleSessionStore.cachedAccessToken(app)
        val refresh = GoogleSessionStore.refreshToken(app)
        if (cached == null && refresh.isBlank()) return
        worker.execute {
            val token = if (refresh.isNotBlank()) {
                GoogleSessionStore.accessTokenForRefresh(app, refresh, persist = false) ?: cached
            } else {
                cached
            } ?: return@execute
            runCatching {
                findFile(token, ACCOUNT_FILE)?.let { deleteFile(token, it) }
            }.onFailure { Log.w(TAG, "Could not remove account backup", it) }
        }
    }

    /** Java-friendly backup that returns whether the upload succeeded. */
    fun backupNow(context: Context): Boolean = runCatching {
        upload(context.applicationContext)
    }.isSuccess

    /** Java-friendly restore that throws instead of exposing kotlin.Result. */
    fun restoreCount(context: Context): Int = restore(context).getOrThrow()

    /** Downloads the account backup and merges it with local chats and GitHub identity. */
    fun restore(context: Context): Result<Int> = runCatching {
        val app = context.applicationContext
        val token = GoogleSessionStore.accessToken(app)
            ?: throw IllegalStateException("Sign in with Google to restore chats")
        var count = 0
        findFile(token, CHAT_FILE)?.let { fileId ->
            val raw = get("$DRIVE/files/$fileId?alt=media", token)
            count = ChatStore.mergeRemote(app, raw)
        }
        findFile(token, ACCOUNT_FILE)?.let { fileId ->
            val raw = get("$DRIVE/files/$fileId?alt=media", token)
            if (GithubStore.restoreAccount(app, raw)) {
                val email = GoogleSessionStore.email(app)
                if (email.isNotBlank()) GithubStore.setLinkedEmail(app, email)
            }
        }
        if (GithubStore.connected) {
            val email = GoogleSessionStore.email(app)
            if (email.isNotBlank()) GithubStore.setLinkedEmail(app, email)
        }
        count
    }

    private fun upload(context: Context) {
        if (!GoogleSessionStore.isSignedIn(context)) return
        val token = GoogleSessionStore.accessToken(context)
            ?: throw IllegalStateException("Google session expired")
        uploadFile(
            context,
            token,
            CHAT_FILE,
            ChatStore.export(context).toByteArray(Charsets.UTF_8),
        )
        if (GithubStore.connected) {
            val email = GoogleSessionStore.email(context)
            if (email.isNotBlank()) GithubStore.setLinkedEmail(context, email)
            uploadFile(
                context,
                token,
                ACCOUNT_FILE,
                GithubStore.exportAccount().toByteArray(Charsets.UTF_8),
            )
        } else {
            findFile(token, ACCOUNT_FILE)?.let { deleteFile(token, it) }
        }
    }

    private fun uploadFile(context: Context, token: String, name: String, payload: ByteArray) {
        val existing = findFile(token, name)
        if (existing == null) createFile(token, name, payload)
        else updateFile(token, existing, payload)
    }

    private fun findFile(token: String, name: String): String? {
        val query = URLEncoder.encode("name='$name' and trashed=false", "UTF-8")
        val raw = get(
            "$DRIVE/files?spaces=appDataFolder&q=$query&fields=files(id,modifiedTime)&pageSize=1",
            token,
        )
        val files = JSONObject(raw).optJSONArray("files") ?: return null
        return files.optJSONObject(0)?.optString("id")?.takeIf { it.isNotBlank() }
    }

    private fun createFile(token: String, name: String, payload: ByteArray) {
        val boundary = "gemini-backup-" + System.nanoTime()
        val metadata = JSONObject().apply {
            put("name", name)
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

    private fun deleteFile(token: String, id: String) {
        request("$DRIVE/files/$id", token, "DELETE", "application/json", ByteArray(0))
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
            doOutput = method != "DELETE"
            connectTimeout = 15000
            readTimeout = 30000
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Content-Type", contentType)
        }
        if (method != "DELETE") {
            connection.outputStream.use { output: OutputStream -> output.write(body) }
        }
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
