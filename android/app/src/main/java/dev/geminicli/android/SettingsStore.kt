package dev.geminicli.android

import android.content.Context

object SettingsStore {
    const val PREFS = "gemini_settings"
    const val DEFAULT_MODEL = "gemini-3.5-flash-lite"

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
}
