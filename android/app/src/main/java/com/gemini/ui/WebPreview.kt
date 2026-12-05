package com.gemini.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.geminicli.android.UiActions

/**
 * In-app browser used for links in model responses. Keeping the page inside
 * the app preserves the chat context and gives the user a predictable menu for
 * copying, sharing or handing the URL to the system browser.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebPreviewDialog(url: String, actions: UiActions) {
    val p = LocalPal.current
    val context = LocalContext.current
    var current by remember(url) { mutableStateOf(url) }
    var title by remember(url) { mutableStateOf(hostOf(url)) }
    var loading by remember(url) { mutableStateOf(true) }
    var pageError by remember(url) { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    var canBack by remember { mutableStateOf(false) }
    var canForward by remember { mutableStateOf(false) }
    val webView = remember { mutableStateOf<WebView?>(null) }

    fun close() = actions.closeWebPreview()

    BackHandler {
        val view = webView.value
        if (view != null && view.canGoBack()) view.goBack() else close()
    }

    Dialog(
        onDismissRequest = ::close,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(Modifier.fillMaxSize().background(p.bg), color = p.bg) {
            Column(Modifier.fillMaxSize().systemBarsPadding()) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(::close) {
                        Icon(Icons.Outlined.Close, "Close preview", tint = p.text)
                    }
                    Column(Modifier.weight(1f)) {
                        Text(
                            title,
                            color = p.text,
                            fontSize = 15.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            hostOf(current),
                            color = p.sub,
                            fontSize = 11.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    IconButton(
                        { webView.value?.let { if (it.canGoBack()) it.goBack() } },
                        enabled = canBack,
                    ) {
                        Icon(Icons.Outlined.ArrowBack, "Back", tint = if (canBack) p.text else p.sub)
                    }
                    IconButton(
                        { webView.value?.let { if (it.canGoForward()) it.goForward() } },
                        enabled = canForward,
                    ) {
                        Icon(
                            Icons.Outlined.ArrowForward,
                            "Forward",
                            tint = if (canForward) p.text else p.sub,
                        )
                    }
                    Box {
                        IconButton({ menu = true }) {
                            Icon(Icons.Outlined.MoreVert, "Preview menu", tint = p.text)
                        }
                        DropdownMenu(
                            menu,
                            { menu = false },
                            containerColor = p.input,
                            shape = RoundedCornerShape(16.dp),
                        ) {
                            DropdownMenuItem(
                                { Text("Reload", color = p.text) },
                                { webView.value?.reload(); menu = false },
                                leadingIcon = { Icon(Icons.Outlined.Refresh, null, tint = p.text) },
                            )
                            DropdownMenuItem(
                                { Text("Copy link", color = p.text) },
                                {
                                    copyLink(context, current)
                                    menu = false
                                },
                                leadingIcon = { Icon(Icons.Outlined.ContentCopy, null, tint = p.text) },
                            )
                            DropdownMenuItem(
                                { Text("Share link", color = p.text) },
                                {
                                    actions.shareText(current)
                                    menu = false
                                },
                                leadingIcon = { Icon(Icons.Outlined.Share, null, tint = p.text) },
                            )
                            DropdownMenuItem(
                                { Text("Open in browser", color = p.text) },
                                {
                                    actions.openUrl(current)
                                    menu = false
                                },
                                leadingIcon = { Icon(Icons.Outlined.OpenInNew, null, tint = p.text) },
                            )
                            DropdownMenuItem(
                                { Text("Close", color = p.text) },
                                {
                                    menu = false
                                    close()
                                },
                                leadingIcon = { Icon(Icons.Outlined.Close, null, tint = p.text) },
                            )
                        }
                    }
                }
                if (loading) {
                    LinearProgressIndicator(
                        Modifier.fillMaxWidth().height(2.dp),
                        color = p.accent,
                        trackColor = p.input,
                    )
                }
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    AndroidView(
                        factory = { viewContext ->
                            WebView(viewContext).apply {
                                settings.apply {
                                    javaScriptEnabled = true
                                    domStorageEnabled = true
                                    setSupportMultipleWindows(false)
                                    javaScriptCanOpenWindowsAutomatically = false
                                    loadsImagesAutomatically = true
                                    builtInZoomControls = true
                                    displayZoomControls = false
                                    mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                                    allowFileAccess = false
                                    allowContentAccess = false
                                }
                                webViewClient = object : WebViewClient() {
                                    override fun shouldOverrideUrlLoading(
                                        view: WebView,
                                        request: WebResourceRequest,
                                    ): Boolean {
                                        val target = request.url.toString()
                                        if (target.startsWith("http://") || target.startsWith("https://")) {
                                            return false
                                        }
                                        actions.openUrl(target)
                                        return true
                                    }

                                    override fun onPageStarted(
                                        view: WebView,
                                        url: String?,
                                        favicon: Bitmap?,
                                    ) {
                                        loading = true
                                        pageError = null
                                        canBack = view.canGoBack()
                                        canForward = view.canGoForward()
                                    }

                                    override fun onPageFinished(view: WebView, url: String?) {
                                        loading = false
                                        canBack = view.canGoBack()
                                        canForward = view.canGoForward()
                                        if (!url.isNullOrBlank()) current = url
                                        if (view.title.isNullOrBlank()) title = hostOf(current)
                                    }

                                    override fun onReceivedError(
                                        view: WebView,
                                        request: WebResourceRequest,
                                        error: WebResourceError,
                                    ) {
                                        if (request.isForMainFrame) {
                                            loading = false
                                            pageError =
                                                error.description?.toString() ?: "Page failed to load"
                                        }
                                    }
                                }
                                webChromeClient = object : WebChromeClient() {
                                    override fun onReceivedTitle(view: WebView, value: String?) {
                                        if (!value.isNullOrBlank()) title = value
                                    }

                                    override fun onProgressChanged(view: WebView, newProgress: Int) {
                                        loading = newProgress < 100
                                    }

                                }
                                tag = url
                                loadUrl(url)
                            }.also { webView.value = it }
                        },
                        update = { view ->
                            if (view.tag != url) {
                                view.tag = url
                                view.loadUrl(url)
                            }
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                    pageError?.let { message ->
                        Column(
                            Modifier.fillMaxSize().background(p.bg).padding(24.dp),
                            verticalArrangement = Arrangement.Center,
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text("Could not open this page", color = p.text, fontSize = 20.sp)
                            Spacer(Modifier.height(8.dp))
                            Text(message, color = p.sub, fontSize = 14.sp)
                            Spacer(Modifier.height(16.dp))
                            TextButton({ webView.value?.reload() }) { Text("Try again") }
                        }
                    }
                }
            }
        }
    }
    DisposableEffect(Unit) {
        onDispose { webView.value?.destroy() }
    }
}

private fun hostOf(url: String): String =
    runCatching { Uri.parse(url).host ?: url }.getOrDefault(url)

private fun copyLink(context: Context, url: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    clipboard?.setPrimaryClip(ClipData.newPlainText("Link", url))
    Toast.makeText(context, "Link copied", Toast.LENGTH_SHORT).show()
}
