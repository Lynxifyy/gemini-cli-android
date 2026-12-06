package dev.geminicli.android

import android.content.Context
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/** GitHub identity and the optional repository workspace. */
object GithubStore {
    private const val PREFS = "gemini_settings"
    private const val API = "https://api.github.com"

    var connected by mutableStateOf(false)
        private set
    var login by mutableStateOf("")
        private set
    var name by mutableStateOf("")
        private set
    var avatarUrl by mutableStateOf("")
        private set
    var repository by mutableStateOf("")
        private set
    var linkedEmail by mutableStateOf("")
        private set
    var revision by mutableStateOf(0)
        private set

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun load(context: Context) {
        val p = prefs(context)
        tokenValue = p.getString("githubToken", "").orEmpty()
        connected = tokenValue.isNotBlank()
        login = p.getString("githubLogin", "").orEmpty()
        name = p.getString("githubName", "").orEmpty()
        avatarUrl = p.getString("githubAvatar", "").orEmpty()
        repository = p.getString("githubRepository", "").orEmpty()
        linkedEmail = p.getString("githubLinkedEmail", "").orEmpty()
        refreshValue = p.getString("githubRefreshToken", "").orEmpty()
        expiresValue = p.getLong("githubExpiresAt", 0L)
        revision++
    }

    fun token(context: Context): String {
        val p = prefs(context)
        val current = p.getString("githubToken", "").orEmpty()
        val expiresAt = p.getLong("githubExpiresAt", 0L)
        val refresh = p.getString("githubRefreshToken", "").orEmpty()
        if (current.isNotBlank() && expiresAt > 0L &&
            expiresAt <= System.currentTimeMillis() + 60_000 && refresh.isNotBlank()
        ) {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                refreshInBackground(context)
                return current
            }
            refreshAccessToken(context, refresh)?.let {
                tokenValue = it
                return it
            }
        }
        tokenValue = current
        return current
    }

    private val refreshLock = Any()

    /** Refreshes an expiring OAuth token without blocking the UI thread. */
    fun refreshInBackground(context: Context) {
        val app = context.applicationContext
        val refresh = prefs(app).getString("githubRefreshToken", "").orEmpty()
        if (refresh.isBlank()) return
        Thread({ refreshAccessToken(app, refresh) }, "github-token-refresh").start()
    }

    /** GitHub App user tokens expire after eight hours; refresh them before use. */
    private fun refreshAccessToken(context: Context, refreshToken: String): String? =
        synchronized(refreshLock) {
            val p = prefs(context)
            val expiresAt = p.getLong("githubExpiresAt", 0L)
            val current = p.getString("githubToken", "").orEmpty()
            if (current.isNotBlank() && expiresAt > System.currentTimeMillis() + 60_000) {
                tokenValue = current
                return current
            }
            if (GithubAppConfig.clientId().isBlank() || GithubAppConfig.clientSecret().isBlank()) {
                return if (current.isNotBlank()) current else null
            }
            runCatching {
                val body = listOf(
                    "client_id" to GithubAppConfig.clientId(),
                    "client_secret" to GithubAppConfig.clientSecret(),
                    "grant_type" to "refresh_token",
                    "refresh_token" to refreshToken,
                ).joinToString("&") { (key, value) ->
                    "${java.net.URLEncoder.encode(key, "UTF-8")}=" +
                        java.net.URLEncoder.encode(value, "UTF-8")
                }
                val connection = URL("https://github.com/login/oauth/access_token")
                    .openConnection() as HttpURLConnection
                connection.requestMethod = "POST"
                connection.connectTimeout = 15_000
                connection.readTimeout = 20_000
                connection.doOutput = true
                connection.setRequestProperty("Accept", "application/json")
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                connection.setRequestProperty("User-Agent", "GeminiCLI-Android")
                OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { it.write(body) }
                val response = connection.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(response)
                val access = json.optString("access_token")
                if (access.isBlank()) {
                    throw IllegalStateException(json.optString("error_description").ifBlank {
                        json.optString("error").ifBlank { "GitHub token refresh failed" }
                    })
                }
                val expiresIn = json.optLong("expires_in", 0L)
                val nextRefresh = json.optString("refresh_token").ifBlank { refreshToken }
                saveOAuth(
                    context,
                    access,
                    nextRefresh,
                    if (expiresIn > 0L) System.currentTimeMillis() + expiresIn * 1000L else 0L,
                )
                p.edit().putString("githubToken", access).apply()
                tokenValue = access
                connected = true
                access
            }.getOrNull()
        }

    fun save(
        context: Context,
        token: String,
        login: String,
        name: String,
        avatarUrl: String,
    ) {
        this.login = login
        this.name = name
        this.avatarUrl = avatarUrl
        tokenValue = token
        connected = token.isNotBlank()
        refreshValue = ""
        expiresValue = 0L
        linkedEmail = ""
        revision++
        prefs(context).edit()
            .putString("githubToken", token)
            .putString("githubLogin", login)
            .putString("githubName", name)
            .putString("githubAvatar", avatarUrl)
            .remove("githubRefreshToken")
            .remove("githubExpiresAt")
            .remove("githubLinkedEmail")
            .apply()
    }

    fun saveOAuth(
        context: Context,
        token: String,
        refreshToken: String,
        expiresAt: Long,
    ) {
        refreshValue = refreshToken
        expiresValue = expiresAt
        prefs(context).edit()
            .putString("githubRefreshToken", refreshToken)
            .putLong("githubExpiresAt", expiresAt)
            .apply()
    }

    fun refreshToken(context: Context): String =
        prefs(context).getString("githubRefreshToken", "").orEmpty()

    fun expiresAt(context: Context): Long = prefs(context).getLong("githubExpiresAt", 0L)

    fun setLinkedEmail(context: Context, value: String) {
        linkedEmail = value.trim()
        prefs(context).edit().putString("githubLinkedEmail", linkedEmail).apply()
    }

    fun exportAccount(): String = JSONObject().apply {
        put("token", tokenValue)
        put("login", login)
        put("name", name)
        put("avatarUrl", avatarUrl)
        put("repository", repository)
        put("linkedEmail", linkedEmail)
        put("refreshToken", refreshValue)
        put("expiresAt", expiresValue)
    }.toString()

    private var tokenValue: String = ""
    private var refreshValue: String = ""
    private var expiresValue: Long = 0L

    fun restoreAccount(context: Context, raw: String): Boolean {
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return false
        val restored = json.optString("token")
        val restoredLogin = json.optString("login")
        if (restored.isBlank() || restoredLogin.isBlank()) return false
        if (connected && login.isNotBlank() && restoredLogin.isNotBlank() && login != restoredLogin) {
            return false
        }
        save(
            context,
            restored,
            restoredLogin,
            json.optString("name").ifBlank { restoredLogin },
            json.optString("avatarUrl"),
        )
        setRepository(context, json.optString("repository"))
        setLinkedEmail(context, json.optString("linkedEmail"))
        val refresh = json.optString("refreshToken")
        if (refresh.isNotBlank()) {
            saveOAuth(context, restored, refresh, json.optLong("expiresAt", 0L))
        }
        return true
    }

    fun setRepository(context: Context, value: String) {
        repository = value
        prefs(context).edit().putString("githubRepository", value).apply()
    }

    fun clear(context: Context) {
        connected = false
        login = ""
        name = ""
        avatarUrl = ""
        repository = ""
        linkedEmail = ""
        tokenValue = ""
        refreshValue = ""
        expiresValue = 0L
        revision++
        prefs(context).edit()
            .remove("githubToken")
            .remove("githubLogin")
            .remove("githubName")
            .remove("githubAvatar")
            .remove("githubRepository")
            .remove("githubRefreshToken")
            .remove("githubExpiresAt")
            .remove("githubLinkedEmail")
            .apply()
    }

    /** Verifies a token and stores the GitHub identity. */
    fun signInWithToken(context: Context, token: String): Result<Unit> = runCatching {
        val json = request(token, "/user")
        val login = json.optString("login")
        if (login.isBlank()) throw IllegalStateException("GitHub did not return an account")
        save(
            context,
            token.trim(),
            login,
            json.optString("name").ifBlank { login },
            json.optString("avatar_url"),
        )
    }

    fun installationCount(token: String): Int = runCatching {
        request(token, "/user/installations").optInt("total_count", 0)
    }.getOrDefault(0)

    fun requestArray(token: String, path: String): org.json.JSONArray {
        val body = requestText(token, path)
        return org.json.JSONArray(body)
    }

    fun request(token: String, path: String): JSONObject =
        JSONObject(requestText(token, path))

    private fun requestText(token: String, path: String): String {
        val connection = URL(if (path.startsWith("http")) path else API + path)
            .openConnection() as HttpURLConnection
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Accept", "application/vnd.github+json")
        connection.setRequestProperty("User-Agent", "GeminiCLI-Android")
        connection.connectTimeout = 15000
        connection.readTimeout = 20000
        val stream = if (connection.responseCode in 200..299) {
            connection.inputStream
        } else {
            connection.errorStream
        }
        val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        if (connection.responseCode !in 200..299) {
            throw IllegalStateException("GitHub API ${connection.responseCode}: $body")
        }
        return body
    }
}
