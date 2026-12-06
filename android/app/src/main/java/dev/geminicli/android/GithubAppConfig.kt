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

    fun installUrl(): String =
        slug().takeIf { it.isNotBlank() }?.let { "https://github.com/apps/$it/installations/new" }.orEmpty()

    fun callbackMatches(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        if (url.startsWith(redirectUri())) return true
        // A callback URL may be a hosted HTTPS page. Capture it before the
        // WebView navigates away; the state check below still protects the flow.
        val uri = Uri.parse(url)
        return !uri.getQueryParameter("code").isNullOrBlank() &&
            !uri.getQueryParameter("state").isNullOrBlank()
    }
}
