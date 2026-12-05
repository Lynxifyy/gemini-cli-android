package com.gemini.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.geminicli.android.AgentQuestion
import dev.geminicli.android.AgentQuestionStore
import dev.geminicli.android.AgentTask
import dev.geminicli.android.AgentTaskStore
import dev.geminicli.android.UiActions
import kotlinx.coroutines.delay

@Composable
fun LiveTaskList() {
    val context = LocalContext.current
    var tasks by remember { mutableStateOf<List<AgentTask>>(emptyList()) }
    LaunchedEffect(Unit) {
        while (true) {
            tasks = AgentTaskStore.load(context)
            delay(700)
        }
    }
    if (tasks.isEmpty()) return
    val p = LocalPal.current
    Column(
        Modifier.fillMaxWidth().padding(bottom = 8.dp)
            .clip(RoundedCornerShape(18.dp)).background(p.input).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Task list", color = p.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        tasks.forEach { task ->
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(task.name, color = p.text, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.weight(1f))
                    Text("${task.progress}%", color = p.accent, fontSize = 13.sp)
                }
                if (task.description.isNotBlank()) {
                    Text(task.description, color = p.sub, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                LinearProgressIndicator(
                    progress = { task.progress / 100f },
                    modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                    color = p.accent,
                    trackColor = p.chip,
                )
            }
        }
    }
}

@Composable
fun LiveQuestion(actions: UiActions) {
    val context = LocalContext.current
    var question by remember { mutableStateOf<AgentQuestion?>(null) }
    var dismissedId by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        while (true) {
            question = AgentQuestionStore.load(context)
            delay(500)
        }
    }
    val current = question?.takeIf { it.id != dismissedId } ?: return
    val p = LocalPal.current
    Column(
        Modifier.fillMaxWidth().padding(bottom = 8.dp)
            .clip(RoundedCornerShape(18.dp)).background(p.chip).padding(14.dp),
    ) {
        Text("Gemini needs your input", color = p.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(current.question, color = p.text, fontSize = 15.sp, modifier = Modifier.padding(top = 6.dp))
        Row(
            Modifier.fillMaxWidth().padding(top = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            current.answers.forEach { answer ->
                Box(
                    Modifier.weight(1f).clip(RoundedCornerShape(12.dp))
                        .background(p.input).clickable {
                            dismissedId = current.id
                            actions.answerQuestion(current, answer)
                        }.padding(12.dp),
                    Alignment.Center,
                ) {
                    Text(answer, color = p.text, fontSize = 13.sp, maxLines = 2)
                }
            }
        }
    }
}
