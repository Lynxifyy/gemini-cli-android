package dev.geminicli.android

import android.content.Context

object SettingsStore {
    const val PREFS = "gemini_settings"
    const val DEFAULT_MODEL = "auto"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun apiKey(context: Context): String =
        prefs(context).getString("apiKey", "") ?: ""

    fun model(context: Context): String =
        prefs(context).getString("model", DEFAULT_MODEL)?.takeIf { it.isNotBlank() }
            ?: DEFAULT_MODEL

    fun approvalMode(context: Context): String =
        prefs(context).getString("approvalMode", "default") ?: "default"

    fun themeMode(context: Context): Int = prefs(context).getInt("themeMode", 0)

    fun motion(context: Context): Boolean = prefs(context).getBoolean("motion", true)

    fun mode(context: Context): String =
        prefs(context).getString("mode", "chat")?.takeIf { it == "task" } ?: "chat"

    fun saveHistory(context: Context): Boolean = prefs(context).getBoolean("saveHistory", true)

    fun googleClientId(context: Context): String =
        prefs(context).getString("googleClientId", BuildConfig.GOOGLE_OAUTH_CLIENT_ID)
            ?.trim().orEmpty()

    fun googleRedirectUri(context: Context): String =
        prefs(context).getString("googleRedirectUri", BuildConfig.GOOGLE_OAUTH_REDIRECT_URI)
            ?.trim().orEmpty()

    fun setApiKey(context: Context, value: String) {
        prefs(context).edit().putString("apiKey", value).apply()
    }

    fun setModel(context: Context, value: String) {
        prefs(context).edit().putString("model", value).apply()
    }

    fun setApprovalMode(context: Context, value: String) {
        prefs(context).edit().putString("approvalMode", value).apply()
    }

    fun setThemeMode(context: Context, value: Int) {
        prefs(context).edit().putInt("themeMode", value).apply()
    }

    fun setMotion(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("motion", value).apply()
    }

    fun setMode(context: Context, value: String) {
        prefs(context).edit().putString("mode", if (value == "task") "task" else "chat").apply()
    }

    fun setSaveHistory(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("saveHistory", value).apply()
    }

    fun setGoogleClientId(context: Context, value: String) {
        prefs(context).edit().putString("googleClientId", value.trim()).apply()
    }

    fun setGoogleRedirectUri(context: Context, value: String) {
        prefs(context).edit().putString("googleRedirectUri", value.trim()).apply()
    }
}
