package com.gemini.ui

import android.annotation.SuppressLint
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.os.Build
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.ImageView
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.UiActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

private fun previewKind(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase()
    return when (ext) {
        "html", "htm" -> "html"
        "xml", "svg" -> "xml"
        "png", "jpg", "jpeg", "gif", "webp", "bmp" -> "image"
        "mp4", "webm", "mkv", "avi", "mov", "m4v", "3gp" -> "video"
        "json", "txt", "md", "kt", "java", "js", "ts", "py", "lua", "css", "gradle" -> "text"
        else -> "text"
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Suppress("ProduceStateDoesNotAssignValue")
@Composable
fun FilePreviewDialog(path: String, actions: UiActions) {
    val p = LocalPal.current
    val file = remember(path) { File(path) }
    val kind = remember(path) { previewKind(file.name) }
    val content by produceState("") {
        value = withContext(Dispatchers.IO) {
            if (kind == "text" || kind == "html" || kind == "xml") {
                runCatching { file.readText() }.getOrDefault("")
            } else ""
        }
    }
    val bitmap by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, path) {
        value = withContext(Dispatchers.IO) {
            if (kind == "image") {
                runCatching { BitmapFactory.decodeFile(path)?.asImageBitmap() }.getOrNull()
            } else null
        }
    }
    Dialog(onDismissRequest = { RuntimeState.closePreview() }) {
        Surface(
            Modifier.fillMaxWidth().fillMaxHeight(0.92f),
            shape = RoundedCornerShape(24.dp),
            color = p.bg,
        ) {
            Column {
                Row(
                    Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        file.name,
                        color = p.text,
                        fontSize = 16.sp,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton({ actions.saveFile(path) }) {
                        Icon(Icons.Outlined.Download, "Download file", tint = p.text)
                    }
                    IconButton({ RuntimeState.closePreview() }) {
                        Icon(Icons.Outlined.Close, "Close preview", tint = p.text)
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth().background(p.input)) {
                    when (kind) {
                        "html", "xml" -> LocalPreview(
                            content,
                            kind,
                            "file://${file.parentFile?.absolutePath ?: ""}/",
                        )
                        "video" -> AndroidView(
                            factory = { context ->
                                VideoView(context).apply {
                                    setVideoPath(path)
                                    setOnPreparedListener { player ->
                                        player.isLooping = true
                                        start()
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                        "image" -> {
                            if (file.extension.equals("gif", true) && Build.VERSION.SDK_INT >= 28) {
                                AndroidView(
                                    factory = { context ->
                                        ImageView(context).apply {
                                            scaleType = ImageView.ScaleType.FIT_CENTER
                                            runCatching {
                                                setImageDrawable(
                                                    ImageDecoder.decodeDrawable(
                                                        ImageDecoder.createSource(file),
                                                    ),
                                                )
                                            }
                                        }
                                    },
                                    modifier = Modifier.fillMaxSize(),
                                )
                            } else {
                            val image = bitmap
                            if (image != null) {
                                Image(
                                    image,
                                    file.name,
                                    Modifier.fillMaxSize(),
                                    contentScale = ContentScale.Fit,
                                )
                            } else {
                                Text("Could not open image", color = p.sub, modifier = Modifier.padding(16.dp))
                            }
                            }
                        }
                        else -> Text(
                            content,
                            color = p.text,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp,
                            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                                .horizontalScroll(rememberScrollState()).padding(12.dp),
                        )
                    }
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun LocalPreview(html: String, kind: String, baseUrl: String) {
    AndroidView(
        factory = { context ->
            WebView(context).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = true
                settings.allowContentAccess = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                settings.loadWithOverviewMode = true
                settings.useWideViewPort = true
            }
        },
        update = { view ->
            if (kind == "xml") {
                val escaped = html
                    .replace("&", "&amp;")
                    .replace("<", "&lt;")
                    .replace(">", "&gt;")
                view.loadDataWithBaseURL(
                    baseUrl,
                    "<pre style=\"white-space:pre-wrap;color:#e3e3e3;background:#131314;padding:12px;font-size:13px\">$escaped</pre>",
                    "text/html",
                    "UTF-8",
                    null,
                )
            } else {
                view.loadDataWithBaseURL(baseUrl, html, "text/html", "UTF-8", null)
            }
        },
        modifier = Modifier.fillMaxSize(),
    )
}
