package dev.geminicli.android

import androidx.activity.ComponentActivity
import android.content.Intent
import android.net.Uri
import android.graphics.Color
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gemini.ui.GeminiTheme
import com.gemini.ui.GithubIcon
import com.gemini.ui.LocalPal
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.SecureRandom
import kotlin.concurrent.thread

/**
 * GitHub connection. Uses the GitHub App user-authorization flow when the
 * build provides app credentials, with a personal access token as a fallback.
 */
class GithubAuthActivity : ComponentActivity() {
    private var oauthState = ""
    private var webView: WebView? = null
    private var exchanging = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#131314")
        window.navigationBarColor = Color.parseColor("#131314")
        setContent {
            GeminiTheme(true) {
                GithubConnectScreen(
                    appConfigured = GithubAppConfig.configured(),
                    onCancel = { finish() },
                    onOpenOAuth = { openOAuth() },
                    onToken = { token, onResult -> checkToken(token, onResult) },
                )
            }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun randomState(): String {
        val bytes = ByteArray(24)
        SecureRandom().nextBytes(bytes)
        return android.util.Base64.encodeToString(
            bytes,
            android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
        )
    }

    private fun openOAuth() {
        oauthState = randomState()
        val web = WebView(this).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                setSupportMultipleWindows(false)
                javaScriptCanOpenWindowsAutomatically = false
                allowFileAccess = false
                allowContentAccess = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?,
                ): Boolean = handleUrl(request?.url?.toString())

                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean =
                    handleUrl(url)

                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                    handleUrl(url)
                }
            }
            loadUrl(GithubAppConfig.authorizeUrl(oauthState))
        }
        webView = web
        val root = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#131314"))
        }
        val bar = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(8), dp(8), dp(8))
        }
        bar.addView(android.widget.TextView(this).apply {
            text = "Sign in with GitHub"
            setTextColor(Color.WHITE)
            textSize = 18f
        }, android.widget.LinearLayout.LayoutParams(0, android.view.ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val overflow = android.widget.Button(this).apply {
            text = "⋮"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = "GitHub sign-in options"
        }
        val popup = android.widget.PopupMenu(this, overflow)
        popup.menu.add(0, 1, 0, "Reload")
        popup.menu.add(0, 2, 1, "Open in browser")
        popup.menu.add(0, 3, 2, "Copy link")
        popup.menu.add(0, 4, 3, "Clear GitHub cookies")
        popup.menu.add(0, 5, 4, "Cancel")
        popup.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                1 -> { webView?.reload(); true }
                2 -> {
                    webView?.url?.let { url ->
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                    }
                    true
                }
                3 -> {
                    val url = webView?.url.orEmpty()
                    val clipboard = getSystemService(android.content.Context.CLIPBOARD_SERVICE)
                        as android.content.ClipboardManager
                    clipboard.setPrimaryClip(android.content.ClipData.newPlainText("GitHub sign-in", url))
                    true
                }
                4 -> {
                    clearGithubCookies()
                    webView?.reload()
                    true
                }
                5 -> { finish(); true }
                else -> false
            }
        }
        overflow.setOnClickListener { popup.show() }
        bar.addView(overflow, android.widget.LinearLayout.LayoutParams(dp(48), dp(48)))
        bar.addView(android.widget.Button(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = "Cancel GitHub sign in"
            setOnClickListener { finish() }
        })
        root.addView(bar, android.widget.LinearLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT, dp(56),
        ))
        root.addView(web, android.widget.LinearLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f,
        ))
        setContentView(root)
    }

    private fun clearGithubCookies() {
        val manager = CookieManager.getInstance()
        listOf("https://github.com", "https://api.github.com").forEach { site ->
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
        if (!GithubAppConfig.callbackMatches(url)) return false
        val uri = android.net.Uri.parse(url)
        val error = uri.getQueryParameter("error")
        if (!error.isNullOrBlank()) {
            runOnUiThread {
                android.widget.Toast.makeText(
                    this,
                    uri.getQueryParameter("error_description") ?: error,
                    android.widget.Toast.LENGTH_LONG,
                ).show()
            }
            finish()
            return true
        }
        val state = uri.getQueryParameter("state")
        val installationId = uri.getQueryParameter("installation_id")
        val setupAction = uri.getQueryParameter("setup_action")
        val installCallback = !installationId.isNullOrBlank() &&
            (setupAction == "install" || setupAction == "update")
        if (!state.isNullOrBlank()) {
            if (state != oauthState) {
                fail("The GitHub sign-in response did not match this request")
                return true
            }
        } else if (!installCallback) {
            fail("The GitHub sign-in response did not match this request")
            return true
        }
        val code = uri.getQueryParameter("code")
        if (code.isNullOrBlank()) {
            // Installing the GitHub App returns installation_id and no OAuth code.
            if (!uri.getQueryParameter("installation_id").isNullOrBlank()) {
                if (GithubStore.connected) {
                    setResult(RESULT_OK)
                    finish()
                } else {
                    webView?.loadUrl(GithubAppConfig.authorizeUrl(oauthState))
                }
                return true
            }
            fail("GitHub did not return an authorization code")
            return true
        }
        if (!exchanging) {
            exchanging = true
            exchangeCode(code)
        }
        return true
    }

    private fun exchangeCode(code: String) {
        thread(name = "github-oauth-exchange") {
            try {
                val body = listOf(
                    "client_id" to GithubAppConfig.clientId(),
                    "client_secret" to GithubAppConfig.clientSecret(),
                    "code" to code,
                    "redirect_uri" to GithubAppConfig.redirectUri(),
                ).joinToString("&") { (key, value) ->
                    "${URLEncoder.encode(key, "UTF-8")}=${URLEncoder.encode(value, "UTF-8")}"
                }
                val connection = URL("https://github.com/login/oauth/access_token")
                    .openConnection() as HttpURLConnection
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.connectTimeout = 15000
                connection.readTimeout = 20000
                connection.setRequestProperty("Accept", "application/json")
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                val text = (if (connection.responseCode in 200..299) connection.inputStream else connection.errorStream)
                    ?.bufferedReader()?.use { it.readText() }.orEmpty()
                val json = JSONObject(text)
                val token = json.optString("access_token")
                if (token.isBlank()) {
                    throw IllegalStateException(
                        json.optString("error_description").ifBlank {
                            json.optString("error").ifBlank { "GitHub did not return a token" }
                        },
                    )
                }
                val result = GithubStore.signInWithToken(this, token)
                if (result.isFailure) throw result.exceptionOrNull() ?: IllegalStateException("GitHub sign-in failed")
                GithubStore.saveOAuth(
                    this,
                    token,
                    json.optString("refresh_token"),
                    json.optLong("expires_in", 0L) * 1000L + System.currentTimeMillis(),
                )
                if (GoogleSessionStore.isSignedIn(this)) {
                    GithubStore.setLinkedEmail(this, GoogleSessionStore.email(this))
                    ChatBackup.schedule(this)
                }
                val install = GithubAppConfig.installUrl(oauthState)
                val needsInstall = install.isNotBlank() && GithubStore.installationCount(token) == 0
                runOnUiThread {
                    if (needsInstall) {
                        runCatching {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(install)))
                        }
                    }
                    setResult(RESULT_OK)
                    finish()
                }
            } catch (error: Exception) {
                exchanging = false
                fail(error.message ?: "GitHub sign-in failed")
            }
        }
    }

    private fun checkToken(token: String, onResult: (String?) -> Unit) {
        thread(name = "github-token-check") {
            val result = GithubStore.signInWithToken(this, token)
            runOnUiThread {
                if (result.isSuccess) {
                    if (GoogleSessionStore.isSignedIn(this)) {
                        GithubStore.setLinkedEmail(this, GoogleSessionStore.email(this))
                        ChatBackup.schedule(this)
                    }
                    setResult(RESULT_OK)
                    finish()
                } else {
                    onResult(result.exceptionOrNull()?.message ?: "GitHub sign-in failed")
                }
            }
        }
    }

    private fun fail(message: String) {
        exchanging = false
        runOnUiThread {
            android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show()
            webView?.loadUrl(GithubAppConfig.authorizeUrl(oauthState))
        }
    }

    override fun onDestroy() {
        webView?.destroy()
        webView = null
        super.onDestroy()
    }
}

@Composable
private fun GithubConnectScreen(
    appConfigured: Boolean,
    onCancel: () -> Unit,
    onOpenOAuth: () -> Unit,
    onToken: (String, (String?) -> Unit) -> Unit,
) {
    val p = LocalPal.current
    var tokenMode by remember { mutableStateOf(!appConfigured) }
    var token by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var checking by remember { mutableStateOf(false) }
    Surface(Modifier.fillMaxSize(), color = p.bg) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.weight(1f))
                IconButton(onCancel) { Icon(Icons.Outlined.Close, "Cancel", tint = p.sub) }
            }
            Box(
                Modifier.size(72.dp).clip(RoundedCornerShape(22.dp)).background(p.input),
                Alignment.Center,
            ) {
                GithubIcon(38.dp, p.text)
            }
            Spacer(Modifier.height(18.dp))
            Text("Connect GitHub", color = p.text, fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
            Text(
                if (appConfigured) "Authorize the Gemini CLI GitHub App to choose repositories."
                else "This build has no GitHub App client configured. Use a personal access token, or add app credentials.",
                color = p.sub,
                fontSize = 14.sp,
                modifier = Modifier.padding(top = 8.dp, bottom = 20.dp),
            )
            if (appConfigured) {
                Button(
                    { onOpenOAuth() },
                    Modifier.fillMaxWidth().height(52.dp),
                    shape = RoundedCornerShape(16.dp),
                ) {
                    GithubIcon(20.dp, p.text)
                    Spacer(Modifier.width(10.dp))
                    Text("Continue with GitHub")
                }
                Spacer(Modifier.height(10.dp))
                TextButton({ tokenMode = !tokenMode }) {
                    Text(if (tokenMode) "Use GitHub App instead" else "Use a personal access token")
                }
            }
            if (tokenMode) {
                Spacer(Modifier.height(14.dp))
                OutlinedTextField(
                    value = token,
                    onValueChange = { token = it; error = null },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Personal access token") },
                    placeholder = { Text("ghp_… or github_pat_…") },
                    singleLine = true,
                    visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                        IconButton({ visible = !visible }) {
                            Icon(if (visible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, null)
                        }
                    },
                    shape = RoundedCornerShape(16.dp),
                )
                Text(
                    "Needs repo and read:user access. The token is stored only in this app's private storage.",
                    color = p.sub,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(top = 6.dp),
                )
                error?.let {
                    Text(it, color = ComposeColor(0xFFFF8A80), fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
                }
                Button(
                    {
                        if (token.isBlank()) {
                            error = "Enter a GitHub token"
                        } else {
                            checking = true
                            onToken(token.trim()) {
                                checking = false
                                error = it
                            }
                        }
                    },
                    Modifier.fillMaxWidth().height(50.dp).padding(top = 12.dp),
                    enabled = !checking,
                    shape = RoundedCornerShape(16.dp),
                ) {
                    if (checking) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else Text("Connect with token")
                }
            }
            if (appConfigured) {
                Spacer(Modifier.height(18.dp))
                Text(
                    "After authorizing, install the app on the repositories you want Gemini to access. GitHub will show an “Allow access” screen.",
                    color = p.sub,
                    fontSize = 12.sp,
                )
            }
            Spacer(Modifier.height(18.dp))
            TextButton(onCancel) { Text("Cancel") }
        }
    }
}
