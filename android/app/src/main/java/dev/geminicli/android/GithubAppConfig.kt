package dev.geminicli.android

import android.net.Uri
import java.net.URLEncoder

/** Build-time configuration for the GitHub App user-authorization flow. */
object GithubAppConfig {
    fun clientId(): String = BuildConfig.GITHUB_APP_CLIENT_ID.trim()
    fun clientSecret(): String = BuildConfig.GITHUB_APP_CLIENT_SECRET.trim()
    fun slug(): String = BuildConfig.GITHUB_APP_SLUG.trim()
    fun redirectUri(): String = BuildConfig.GITHUB_APP_REDIRECT_URI.trim()
    fun configured(): Boolean = clientId().isNotBlank() && clientSecret().isNotBlank()

    fun authorizeUrl(state: String): String {
        val redirect = URLEncoder.encode(redirectUri(), "UTF-8")
        val encodedState = URLEncoder.encode(state, "UTF-8")
        return "https://github.com/login/oauth/authorize?client_id=${URLEncoder.encode(clientId(), "UTF-8")}" +
            "&redirect_uri=$redirect&state=$encodedState"
    }

    fun installUrl(state: String? = null): String {
        val base = slug().takeIf { it.isNotBlank() }
            ?.let { "https://github.com/apps/$it/installations/new" }
            .orEmpty()
        if (base.isBlank() || state.isNullOrBlank()) return base
        return "$base?state=${URLEncoder.encode(state, "UTF-8")}"
    }

    fun callbackMatches(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        if (redirectUri().isNotBlank() && url.startsWith(redirectUri())) return true
        // GitHub's combined install + authorize callback includes installation_id
        // but not always state. Capture it before the WebView navigates away.
        val uri = Uri.parse(url)
        val code = uri.getQueryParameter("code")
        val state = uri.getQueryParameter("state")
        val installation = uri.getQueryParameter("installation_id")
        val host = uri.host.orEmpty().lowercase()
        val trustedHost = host == "github.com" || host.endsWith(".github.com")
        return trustedHost && (!installation.isNullOrBlank() ||
            (!code.isNullOrBlank() && (!state.isNullOrBlank() || !installation.isNullOrBlank())))
    }
}
