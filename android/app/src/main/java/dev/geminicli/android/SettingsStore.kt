package dev.geminicli.android

import android.content.Context

data class UiAppearance(
    val accent: String = "blue",
    val density: String = "comfortable",
    val bubble: String = "rounded",
    val fontScale: Float = 1.0f,
    val amoled: Boolean = false,
)

object SettingsStore {
    const val PREFS = "gemini_settings"
    const val DEFAULT_MODEL = "auto"
    const val DEFAULT_GOOGLE_CLIENT_ID =
        "213882080705-l5hla3g0esh52qppcf4qnlns2mgfmv1b.apps.googleusercontent.com"
    const val DEFAULT_GOOGLE_REDIRECT_URI = "dev.geminicli.android:/oauth2redirect"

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

    fun appearance(context: Context): UiAppearance {
        val p = prefs(context)
        return UiAppearance(
            accent = p.getString("accent", "blue") ?: "blue",
            density = p.getString("density", "comfortable") ?: "comfortable",
            bubble = p.getString("bubble", "rounded") ?: "rounded",
            fontScale = p.getFloat("fontScale", 1.0f).coerceIn(0.85f, 1.3f),
            amoled = p.getBoolean("amoled", false),
        )
    }

    fun motion(context: Context): Boolean = prefs(context).getBoolean("motion", true)

    fun mode(context: Context): String =
        prefs(context).getString("mode", "chat")
            ?.takeIf { it == "task" || it == "rustbucket" }
            ?: "chat"

    fun saveHistory(context: Context): Boolean = prefs(context).getBoolean("saveHistory", true)

    /** The client ID override. The built-in default is never exposed here. */
    fun googleClientIdOverride(context: Context): String =
        prefs(context).getString("googleClientId", "")?.trim().orEmpty()

    fun googleClientId(context: Context): String {
        val builtIn = DEFAULT_GOOGLE_CLIENT_ID
        if (!developerMode(context)) return builtIn
        return googleClientIdOverride(context).ifBlank { builtIn }
    }

    fun googleRedirectUriOverride(context: Context): String =
        prefs(context).getString("googleRedirectUri", "")?.trim().orEmpty()

    fun googleRedirectUri(context: Context): String {
        val builtIn = DEFAULT_GOOGLE_REDIRECT_URI
        if (!developerMode(context)) return builtIn
        return googleRedirectUriOverride(context).ifBlank { builtIn }
    }

    fun developerMode(context: Context): Boolean =
        prefs(context).getBoolean("developerMode", false)

    fun setupComplete(context: Context): Boolean =
        prefs(context).getBoolean("setupComplete", false)

    fun githubClientId(context: Context): String =
        BuildConfig.GITHUB_OAUTH_CLIENT_ID.trim()

    fun activeWorkspace(context: Context): String =
        prefs(context).getString("activeWorkspace", "").orEmpty()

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

    fun setAppearance(context: Context, value: UiAppearance) {
        prefs(context).edit()
            .putString("accent", value.accent)
            .putString("density", value.density)
            .putString("bubble", value.bubble)
            .putFloat("fontScale", value.fontScale)
            .putBoolean("amoled", value.amoled)
            .apply()
    }

    fun setMotion(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("motion", value).apply()
    }

    fun setMode(context: Context, value: String) {
        val mode = when (value) {
            "task" -> "task"
            "rustbucket" -> "rustbucket"
            else -> "chat"
        }
        prefs(context).edit().putString("mode", mode).apply()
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

    fun setDeveloperMode(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("developerMode", value).apply()
    }

    fun setSetupComplete(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("setupComplete", value).apply()
    }

    fun setActiveWorkspace(context: Context, value: String) {
        prefs(context).edit().putString("activeWorkspace", value).apply()
    }

    /** UI language tag. English is the source language; other tags are stored for the picker. */
    fun language(context: Context): String =
        prefs(context).getString("language", "en") ?: "en"

    fun setLanguage(context: Context, value: String) {
        prefs(context).edit().putString("language", value).apply()
    }

    fun helpImprove(context: Context): Boolean =
        prefs(context).getBoolean("helpImprove", true)

    fun setHelpImprove(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("helpImprove", value).apply()
    }

    fun rustbucketLocalFirst(context: Context): Boolean =
        prefs(context).getBoolean("rustbucketLocalFirst", true)

    fun setRustbucketLocalFirst(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("rustbucketLocalFirst", value).apply()
    }

    fun rustbucketSubagents(context: Context): Boolean =
        prefs(context).getBoolean("rustbucketSubagents", true)

    fun setRustbucketSubagents(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("rustbucketSubagents", value).apply()
    }

    fun rustbucketUseModel(context: Context): Boolean =
        prefs(context).getBoolean("rustbucketUseModel", true)

    fun setRustbucketUseModel(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean("rustbucketUseModel", value).apply()
    }

    fun rustbucketLocalModelUrl(context: Context): String =
        prefs(context).getString("rustbucketLocalModelUrl", "") ?: ""

    fun setRustbucketLocalModelUrl(context: Context, value: String) {
        prefs(context).edit().putString("rustbucketLocalModelUrl", value.trim()).apply()
    }
}
