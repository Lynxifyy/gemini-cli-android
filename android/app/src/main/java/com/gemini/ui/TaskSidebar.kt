package com.gemini.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.List
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.geminicli.android.AgentTask

fun activeTasks(tasks: List<AgentTask>): List<AgentTask> =
    tasks.filter { it.status != "done" && it.progress < 100 }

@Composable
fun TaskSidebarHost(
    open: Boolean,
    tasks: List<AgentTask>,
    onClose: () -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        AnimatedVisibility(open, enter = fadeIn(), exit = fadeOut()) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.5f))
                    .clickable(onClick = onClose),
            )
        }
        AnimatedVisibility(
            open,
            Modifier.align(Alignment.CenterEnd),
            enter = slideInHorizontally { it } + fadeIn(),
            exit = slideOutHorizontally { it } + fadeOut(),
        ) {
            TaskSidebar(tasks, onClose)
        }
    }
}

@Composable
private fun TaskSidebar(tasks: List<AgentTask>, onClose: () -> Unit) {
    val p = LocalPal.current
    Surface(
        Modifier.widthIn(max = 360.dp).fillMaxWidth(0.88f).fillMaxHeight(),
        color = p.bg,
        tonalElevation = 6.dp,
        shape = RoundedCornerShape(topStart = 26.dp, bottomStart = 26.dp),
    ) {
        Column(Modifier.fillMaxSize().padding(18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(p.chip),
                    Alignment.Center,
                ) {
                    Icon(Icons.Outlined.List, null, tint = p.accent)
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("Agent tasks", color = p.text, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        if (tasks.isEmpty()) "Nothing running" else "${tasks.size} active",
                        color = p.sub,
                        fontSize = 12.sp,
                    )
                }
                IconButton(onClose) { Icon(Icons.Outlined.Close, "Close tasks", tint = p.sub) }
            }
            Spacer(Modifier.height(16.dp))
            if (tasks.isEmpty()) {
                Text(
                    "Tasks appear here while Gemini is working. Completed tasks are hidden automatically.",
                    color = p.sub,
                    fontSize = 14.sp,
                )
            } else {
                Column(
                    Modifier.weight(1f).verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    tasks.forEach { task ->
                        Column(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp))
                                .background(p.input).padding(14.dp),
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    task.name,
                                    color = p.text,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                Text("${task.progress}%", color = p.accent, fontSize = 13.sp)
                            }
                            if (task.description.isNotBlank()) {
                                Text(
                                    task.description,
                                    color = p.sub,
                                    fontSize = 12.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(top = 4.dp),
                                )
                            }
                            LinearProgressIndicator(
                                progress = { task.progress / 100f },
                                modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
                                color = p.accent,
                                trackColor = p.chip,
                            )
                        }
                    }
                }
            }
        }
    }
}
