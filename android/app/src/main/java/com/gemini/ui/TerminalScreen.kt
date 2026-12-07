package com.gemini.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.geminicli.android.TerminalClient
import dev.geminicli.android.UiActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private data class TerminalLine(val text: String, val error: Boolean = false)

@Composable
fun TerminalScreen(back: () -> Unit, actions: UiActions) {
    val context = LocalContext.current
    val p = LocalPal.current
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var lines by remember {
        mutableStateOf(
            listOf(
                TerminalLine("Gemini terminal · /system/bin/sh · ${'$'}PATH"),
                TerminalLine("Type a command. History: ↑ / ↓."),
            ),
        )
    }
    val history = remember { mutableListOf<String>() }
    var historyAt by remember { mutableIntStateOf(-1) }
    val list = rememberLazyListState()

    fun runCommand() {
        val command = input.trim()
        if (command.isEmpty() || busy) return
        input = ""
        history.add(command)
        historyAt = history.size
        busy = true
        lines = lines + TerminalLine("$ $command")
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) { TerminalClient(context).run(command) }
                val output = buildString {
                    append(result.stdout)
                    if (result.stderr.isNotBlank()) {
                        if (isNotEmpty() && !endsWith("\n")) append('\n')
                        append(result.stderr)
                    }
                    if (isEmpty()) append("[exit ${result.code}]")
                }.trimEnd()
                lines = lines + TerminalLine(output, !result.ok)
            } catch (error: Exception) {
                lines = lines + TerminalLine(error.message ?: "Command failed", true)
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(lines.size) {
        if (lines.isNotEmpty()) list.animateScrollToItem(lines.lastIndex)
    }

    Column(Modifier.fillMaxSize().background(p.bg).systemBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(back) { Icon(Icons.Outlined.ArrowBack, "Back", tint = p.text) }
            Column(Modifier.weight(1f)) {
                Text("Terminal", color = p.text, fontSize = 22.sp)
                Text("Advanced shell · active workspace", color = p.sub, fontSize = 11.sp)
            }
            IconButton({ lines = lines.take(2) }) {
                Icon(Icons.Outlined.DeleteSweep, "Clear terminal", tint = p.text)
            }
        }
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp),
            list,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            items(lines.size) { index ->
                val line = lines[index]
                Text(
                    line.text,
                    color = if (line.error) Color(0xFFFF8A80) else p.text,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                )
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(8.dp)
                .clip(RoundedCornerShape(18.dp)).background(p.input)
                .padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("$", color = p.accent, fontFamily = FontFamily.Monospace)
            Spacer(Modifier.width(8.dp))
            Box(Modifier.weight(1f)) {
                if (input.isEmpty()) {
                    Text("Run a command", color = p.sub, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                }
                BasicTextField(
                    input,
                    { input = it },
                    Modifier.fillMaxWidth(),
                    textStyle = TextStyle(color = p.text, fontFamily = FontFamily.Monospace, fontSize = 13.sp),
                    cursorBrush = SolidColor(p.text),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        imeAction = androidx.compose.ui.text.input.ImeAction.Send,
                    ),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(
                        onSend = { runCommand() },
                    ),
                )
            }
            IconButton({
                if (history.isNotEmpty()) {
                    historyAt = if (historyAt < 0) history.lastIndex else (historyAt - 1).coerceAtLeast(0)
                    input = history[historyAt]
                }
            }, enabled = history.isNotEmpty()) {
                Icon(Icons.Outlined.KeyboardArrowUp, "Previous command", tint = p.sub)
            }
            IconButton({
                if (history.isNotEmpty()) {
                    historyAt = (historyAt + 1).coerceAtMost(history.lastIndex)
                    input = history[historyAt]
                }
            }, enabled = history.isNotEmpty()) {
                Icon(Icons.Outlined.KeyboardArrowDown, "Next command", tint = p.sub)
            }
            IconButton({ runCommand() }, enabled = input.isNotBlank() && !busy) {
                if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                else Icon(Icons.Outlined.Send, "Run command", tint = p.text)
            }
        }
    }
}
