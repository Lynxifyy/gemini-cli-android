package com.gemini.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Error
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.geminicli.android.Attachment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

private fun attachmentSize(bytes: Long): String = when {
    bytes >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}

@Suppress("ProduceStateDoesNotAssignValue")
@Composable
fun AttachmentCard(
    attachment: Attachment,
    onRemove: (() -> Unit)?,
    onPreview: (() -> Unit)? = null,
) {
    val p = LocalPal.current
    val bitmap by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, attachment.path) {
        value = withContext(Dispatchers.IO) {
            if (!attachment.isImage || attachment.path.isBlank()) null
            else runCatching {
                BitmapFactory.decodeFile(attachment.path)?.asImageBitmap()
            }.getOrNull()
        }
    }
    val landscape = attachment.width >= attachment.height
    val card = Modifier.widthIn(min = 150.dp, max = 300.dp)
        .clip(RoundedCornerShape(18.dp))
        .background(p.input)
    Row(
        (if (onPreview != null) card.clickable(onClick = onPreview) else card).padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val image = bitmap
        if (image != null) {
            Image(
                image,
                attachment.name,
                Modifier
                    .width(if (landscape) 132.dp else 92.dp)
                    .height(if (landscape) 92.dp else 124.dp)
                    .clip(RoundedCornerShape(12.dp)),
                contentScale = ContentScale.Crop,
            )
            Spacer(Modifier.width(10.dp))
        } else {
            Box(
                Modifier.size(42.dp).clip(RoundedCornerShape(12.dp))
                    .background(p.chip),
                Alignment.Center,
            ) {
                Text(
                    File(attachment.name).extension.uppercase().ifBlank { "FILE" }.take(4),
                    color = p.sub,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.width(10.dp))
        }
        Column(Modifier.weight(1f, fill = false)) {
            Text(
                attachment.name,
                color = p.text,
                fontSize = 14.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                if (attachment.success) attachmentSize(attachment.size)
                else attachment.error.ifBlank { "Could not import" },
                color = if (attachment.success) p.sub else Color(0xFFFF6B6B),
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(
            if (attachment.success) Icons.Outlined.CheckCircle else Icons.Outlined.Error,
            if (attachment.success) "Imported" else "Import failed",
            tint = if (attachment.success) Color(0xFF4CD964) else Color(0xFFFF5252),
            modifier = Modifier.padding(start = 8.dp).size(20.dp),
        )
        onRemove?.let {
            IconButton(it, modifier = Modifier.size(28.dp)) {
                Icon(Icons.Outlined.Close, "Remove attachment", tint = p.sub, modifier = Modifier.size(16.dp))
            }
        }
    }
}

@Suppress("ProduceStateDoesNotAssignValue")
@Composable
fun GeneratedFiles(files: List<Attachment>, actions: dev.geminicli.android.UiActions) {
    val p = LocalPal.current
    Column(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        files.forEach { file ->
            val bitmap by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, file.path) {
                value = withContext(Dispatchers.IO) {
                    if (!file.isImage) null
                    else runCatching {
                        BitmapFactory.decodeFile(file.path)?.asImageBitmap()
                    }.getOrNull()
                }
            }
            val image = bitmap
            val asImage = file.display == "image" || (file.display.isBlank() && file.isImage)
            if (asImage && image != null) {
                Box(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(20.dp))
                        .background(p.chip),
                ) {
                    Image(
                        image,
                        file.name,
                        Modifier.fillMaxWidth().heightIn(min = 120.dp, max = 320.dp)
                            .clickable { actions.previewFile(file.path) },
                        contentScale = ContentScale.Fit,
                    )
                    Box(
                        Modifier.align(Alignment.TopEnd).padding(10.dp)
                            .size(42.dp).clip(RoundedCornerShape(14.dp))
                            .background(Color(0x99000000)),
                        Alignment.Center,
                    ) {
                        IconButton({ actions.saveFile(file.path) }, Modifier.size(42.dp)) {
                            Icon(
                                Icons.Outlined.Download,
                                "Download ${file.name}",
                                tint = Color.White,
                                modifier = Modifier.size(21.dp),
                            )
                        }
                    }
                }
            } else {
                Row(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(p.chip)
                        .clickable { actions.previewFile(file.path) }
                        .padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier.size(44.dp).clip(RoundedCornerShape(13.dp))
                            .background(p.input),
                        Alignment.Center,
                    ) {
                        Text(
                            File(file.name).extension.uppercase().ifBlank { "FILE" }.take(4),
                            color = p.sub,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            File(file.name).name,
                            color = p.text,
                            fontSize = 14.sp,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(attachmentSize(file.size), color = p.sub, fontSize = 12.sp)
                    }
                    IconButton({ actions.saveFile(file.path) }, Modifier.size(46.dp)) {
                        Icon(
                            Icons.Outlined.Download,
                            "Download ${file.name}",
                            tint = p.accent,
                            modifier = Modifier.size(22.dp),
                        )
                    }
                }
            }
        }
    }
}
