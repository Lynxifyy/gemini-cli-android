package dev.geminicli.android

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import kotlin.concurrent.thread

/**
 * In-app OAuth 2.0 authorization-code flow with PKCE.
 *
 * The client ID and redirect URI come from the build or a developer override.
 * No client secret is used: this is a public installed-app client.
 */
class GoogleAuthActivity : Activity() {
    companion object {
        const val EXTRA_CLIENT_ID = "client_id"
        const val EXTRA_REDIRECT_URI = "redirect_uri"
        const val EXTRA_EMAIL = "email"
        const val EXTRA_NAME = "name"
        const val EXTRA_PICTURE = "picture"
        const val EXTRA_ACCESS_TOKEN = "access_token"
        const val EXTRA_REFRESH_TOKEN = "refresh_token"
        const val EXTRA_EXPIRES_AT = "expires_at"

        private const val AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
        private const val TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
        private const val USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo"
    }

    private lateinit var webView: WebView
    private lateinit var clientId: String
    private lateinit var redirectUri: String
    private lateinit var state: String
    private lateinit var codeVerifier: String

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        clientId = intent.getStringExtra(EXTRA_CLIENT_ID).orEmpty().trim()
        redirectUri = intent.getStringExtra(EXTRA_REDIRECT_URI)
            .orEmpty()
            .ifBlank { BuildConfig.GOOGLE_OAUTH_REDIRECT_URI }
        if (clientId.isEmpty()) {
            finishWithError("Google OAuth client ID is not configured")
            return
        }

        state = randomBase64(24)
        codeVerifier = randomBase64(48)
        val challenge = base64Url(
            MessageDigest.getInstance("SHA-256")
                .digest(codeVerifier.toByteArray(Charsets.US_ASCII)),
        )

        window.statusBarColor = Color.parseColor("#131314")
        window.navigationBarColor = Color.parseColor("#131314")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#131314"))
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(8), dp(8), dp(8), dp(8))
            gravity = android.view.Gravity.CENTER_VERTICAL
        }
        val title = TextView(this).apply {
            text = "Sign in with Google"
            setTextColor(Color.WHITE)
            textSize = 18f
        }
        val close = Button(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = "Close sign in"
            setOnClickListener { cancel() }
        }
        val overflow = Button(this).apply {
            text = "⋮"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = "Sign-in options"
        }
        bar.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(overflow, LinearLayout.LayoutParams(dp(48), dp(48)))
        bar.addView(close, LinearLayout.LayoutParams(dp(48), dp(48)))
        root.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)))

        webView = WebView(this)
        root.addView(webView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        val popup = PopupMenu(this, overflow)
        popup.menu.add(0, 1, 0, "Reload")
        popup.menu.add(0, 2, 1, "Clear Google cookies")
        popup.menu.add(0, 3, 2, "Cancel")
        popup.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                1 -> {
                    webView.reload()
                    true
                }
                2 -> {
                    clearGoogleCookies()
                    webView.reload()
                    true
                }
                3 -> {
                    cancel()
                    true
                }
                else -> false
            }
        }
        overflow.setOnClickListener { popup.show() }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setSupportMultipleWindows(false)
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        CookieManager.getInstance().setAcceptCookie(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean = handleUrl(request?.url?.toString())

            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean =
                handleUrl(url)
        }

        val authUrl = Uri.parse(AUTH_ENDPOINT).buildUpon()
            .appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", redirectUri)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter(
                "scope",
                "openid email profile https://www.googleapis.com/auth/drive.appdata",
            )
            .appendQueryParameter("access_type", "offline")
            .appendQueryParameter("include_granted_scopes", "true")
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .appendQueryParameter("state", state)
            .appendQueryParameter("prompt", "select_account consent")
            .build()
            .toString()
        webView.loadUrl(authUrl)
    }

    private fun clearGoogleCookies() {
        val manager = CookieManager.getInstance()
        listOf("https://accounts.google.com", "https://www.google.com").forEach { site ->
            manager.getCookie(site)?.split(';')?.forEach { pair ->
                val name = pair.substringBefore('=').trim()
                if (name.isNotEmpty()) {
                    manager.setCookie(site, "$name=; Max-Age=0; path=/")
                }
            }
        }
        manager.flush()
    }

    private fun handleUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        if (url.startsWith(redirectUri)) {
            completeRedirect(url)
            return true
        }
        val parsed = Uri.parse(url)
        if (parsed.scheme == "https" && parsed.host == Uri.parse(redirectUri).host &&
            parsed.path == Uri.parse(redirectUri).path
        ) {
            completeRedirect(url)
            return true
        }
        return false
    }

    private fun completeRedirect(url: String) {
        val uri = Uri.parse(url)
        val error = uri.getQueryParameter("error")
        if (!error.isNullOrBlank()) {
            finishWithError(uri.getQueryParameter("error_description") ?: error)
            return
        }
        if (uri.getQueryParameter("state") != state) {
            finishWithError("The sign-in response did not match this request")
            return
        }
        val code = uri.getQueryParameter("code")
        if (code.isNullOrBlank()) {
            finishWithError("Google did not return an authorization code")
            return
        }
        exchangeCode(code)
    }

    private fun exchangeCode(code: String) {
        thread(name = "google-oauth-exchange") {
            try {
                val body = listOf(
                    "code" to code,
                    "client_id" to clientId,
                    "redirect_uri" to redirectUri,
                    "grant_type" to "authorization_code",
                    "code_verifier" to codeVerifier,
                ).joinToString("&") { (key, value) ->
                    "${encode(key)}=${encode(value)}"
                }
                val tokenJson = JSONObject(postForm(TOKEN_ENDPOINT, body))
                val accessToken = tokenJson.optString("access_token")
                if (accessToken.isBlank()) {
                    throw IllegalStateException(
                        tokenJson.optString("error_description").ifBlank {
                            tokenJson.optString("error").ifBlank { "No access token returned" }
                        },
                    )
                }
                val profile = fetchProfile(accessToken, tokenJson.optString("id_token"))
                val expiresAt = System.currentTimeMillis() +
                    tokenJson.optLong("expires_in", 3600L) * 1000L
                runOnUiThread {
                    setResult(
                        RESULT_OK,
                        Intent()
                            .putExtra(EXTRA_EMAIL, profile.first)
                            .putExtra(EXTRA_NAME, profile.second)
                            .putExtra(EXTRA_PICTURE, profile.third)
                            .putExtra(EXTRA_ACCESS_TOKEN, accessToken)
                            .putExtra(EXTRA_REFRESH_TOKEN, tokenJson.optString("refresh_token"))
                            .putExtra(EXTRA_EXPIRES_AT, expiresAt),
                    )
                    finish()
                }
            } catch (error: Exception) {
                runOnUiThread { finishWithError(error.message ?: "Sign-in failed") }
            }
        }
    }

    private fun fetchProfile(accessToken: String, idToken: String): Triple<String, String, String> {
        try {
            val connection = URL(USERINFO_ENDPOINT).openConnection() as HttpURLConnection
            connection.setRequestProperty("Authorization", "Bearer $accessToken")
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            val json = JSONObject(body)
            return Triple(
                json.optString("email"),
                json.optString("name"),
                json.optString("picture"),
            )
        } catch (_: Exception) {
            return profileFromIdToken(idToken)
        }
    }

    private fun profileFromIdToken(idToken: String): Triple<String, String, String> {
        if (idToken.isBlank()) return Triple("", "", "")
        return try {
            val payload = idToken.split('.')[1]
            val json = JSONObject(
                String(Base64.decode(payload, Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8),
            )
            Triple(
                json.optString("email"),
                json.optString("name"),
                json.optString("picture"),
            )
        } catch (_: Exception) {
            Triple("", "", "")
        }
    }

    private fun postForm(endpoint: String, body: String): String {
        val connection = URL(endpoint).openConnection() as HttpURLConnection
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
            throw IllegalStateException(
                "Google token exchange failed (${connection.responseCode}): $response",
            )
        }
        return response
    }

    private fun finishWithError(message: String) {
        val lower = message.lowercase()
        val friendly = when {
            lower.contains("access_denied") || lower.contains("403") ->
                "Google blocked this sign-in. Add this Gmail address as a Test user in Google Cloud Console → OAuth consent screen, or publish the app. Then try again."
            lower.contains("invalid_client") ->
                "The Google OAuth client ID or redirect URI does not match this build."
            lower.contains("redirect_uri_mismatch") ->
                "The redirect URI is not registered for this OAuth client. Check the Android and web client settings."
            lower.contains("network") || lower.contains("timeout") ->
                "Google sign-in could not reach the network. Check the connection and try again."
            else -> message
        }
        Toast.makeText(this, friendly, Toast.LENGTH_LONG).show()
        setResult(RESULT_CANCELED)
        finish()
    }

    private fun cancel() {
        setResult(RESULT_CANCELED)
        finish()
    }

    private fun randomBase64(bytes: Int): String {
        val data = ByteArray(bytes)
        SecureRandom().nextBytes(data)
        return base64Url(data)
    }

    private fun base64Url(data: ByteArray): String =
        Base64.encodeToString(
            data,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING,
        )

    private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    @Deprecated("Deprecated in Activity")
    override fun onBackPressed() {
        cancel()
    }
}
