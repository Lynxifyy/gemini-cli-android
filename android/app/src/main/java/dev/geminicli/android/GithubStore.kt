package dev.geminicli.android

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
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

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun load(context: Context) {
        val p = prefs(context)
        connected = p.getString("githubToken", "").orEmpty().isNotBlank()
        login = p.getString("githubLogin", "").orEmpty()
        name = p.getString("githubName", "").orEmpty()
        avatarUrl = p.getString("githubAvatar", "").orEmpty()
        repository = p.getString("githubRepository", "").orEmpty()
    }

    fun token(context: Context): String =
        prefs(context).getString("githubToken", "").orEmpty()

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
        connected = token.isNotBlank()
        prefs(context).edit()
            .putString("githubToken", token)
            .putString("githubLogin", login)
            .putString("githubName", name)
            .putString("githubAvatar", avatarUrl)
            .apply()
    }

    fun saveOAuth(
        context: Context,
        token: String,
        refreshToken: String,
        expiresAt: Long,
    ) {
        prefs(context).edit()
            .putString("githubRefreshToken", refreshToken)
            .putLong("githubExpiresAt", expiresAt)
            .apply()
    }

    fun refreshToken(context: Context): String =
        prefs(context).getString("githubRefreshToken", "").orEmpty()

    fun expiresAt(context: Context): Long = prefs(context).getLong("githubExpiresAt", 0L)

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
        prefs(context).edit()
            .remove("githubToken")
            .remove("githubLogin")
            .remove("githubName")
            .remove("githubAvatar")
            .remove("githubRepository")
            .remove("githubRefreshToken")
            .remove("githubExpiresAt")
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
