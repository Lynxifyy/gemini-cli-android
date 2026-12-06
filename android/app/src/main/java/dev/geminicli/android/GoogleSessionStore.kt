package dev.geminicli.android

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Persists the Google OAuth session used for Drive app-data chat backups. */
object GoogleSessionStore {
    private const val PREFS = "gemini_settings"
    private const val TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun save(
        context: Context,
        email: String,
        accessToken: String,
        refreshToken: String,
        expiresAt: Long,
    ) {
        prefs(context).edit()
            .putString("googleSessionEmail", email)
            .putString("googleAccessToken", accessToken)
            .putString("googleRefreshToken", refreshToken)
            .putLong("googleExpiresAt", expiresAt)
            .apply()
    }

    fun clear(context: Context) {
        prefs(context).edit()
            .remove("googleSessionEmail")
            .remove("googleAccessToken")
            .remove("googleRefreshToken")
            .remove("googleExpiresAt")
            .apply()
    }

    fun isSignedIn(context: Context): Boolean =
        prefs(context).getString("googleRefreshToken", "").orEmpty().isNotBlank() ||
            prefs(context).getString("googleAccessToken", "").orEmpty().isNotBlank()

    fun email(context: Context): String =
        prefs(context).getString("googleSessionEmail", "").orEmpty()

    fun cachedAccessToken(context: Context): String? =
        prefs(context).getString("googleAccessToken", "").orEmpty().takeIf { it.isNotBlank() }

    fun refreshToken(context: Context): String =
        prefs(context).getString("googleRefreshToken", "").orEmpty()

    /** Returns a valid access token, refreshing it when needed. */
    @Synchronized
    fun accessToken(context: Context): String? {
        val prefs = prefs(context)
        val access = prefs.getString("googleAccessToken", "").orEmpty()
        val refresh = prefs.getString("googleRefreshToken", "").orEmpty()
        val expiresAt = prefs.getLong("googleExpiresAt", 0L)
        if (access.isNotBlank() && expiresAt > System.currentTimeMillis() + 60_000L) {
            return access
        }
        if (refresh.isBlank()) return access.ifBlank { null }
        return accessTokenForRefresh(context, refresh)
    }

    /** Exchanges a refresh token even after the local session was cleared. */
    fun accessTokenForRefresh(context: Context, refresh: String, persist: Boolean = true): String? {
        if (refresh.isBlank()) return null
        val body = listOf(
            "client_id" to SettingsStore.googleClientId(context),
            "refresh_token" to refresh,
            "grant_type" to "refresh_token",
        ).joinToString("&") { (key, value) ->
            "${encode(key)}=${encode(value)}"
        }
        return runCatching {
            val connection = URL(TOKEN_ENDPOINT).openConnection() as HttpURLConnection
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.connectTimeout = 15000
            connection.readTimeout = 20000
            connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val stream = if (connection.responseCode in 200..299) {
                connection.inputStream
            } else {
                connection.errorStream
            }
            val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (connection.responseCode !in 200..299) {
                throw IllegalStateException("Google token refresh failed (${connection.responseCode})")
            }
            val json = JSONObject(response)
            val next = json.optString("access_token")
            if (next.isBlank()) throw IllegalStateException("No access token returned")
            if (persist) {
                prefs(context).edit()
                    .putString("googleAccessToken", next)
                    .putLong("googleExpiresAt", System.currentTimeMillis() +
                        json.optLong("expires_in", 3600L) * 1000L)
                    .apply()
            }
            next
        }.getOrNull()
    }

    private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")
}
