package com.gemini.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Alignment.Companion.CenterVertically
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.*
import dev.geminicli.android.Attachment
import dev.geminicli.android.GithubStore
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.UiActions
import kotlinx.coroutines.delay

class Turn(
    val q: String,
    val attachments: List<Attachment> = emptyList(),
) {
    var phase by mutableIntStateOf(0)
    var text by mutableStateOf("")
    var status by mutableStateOf("Thinking")
    var statusDetail by mutableStateOf("")
    var statusStartedAt by mutableLongStateOf(System.currentTimeMillis())
}

data class ModelChoice(val id: String, val name: String, val description: String)

val Models = listOf(
    ModelChoice("auto", "Auto", "Let Gemini choose the best model"),
    ModelChoice("gemini-3.5-flash", "Everyday help", "Gemini 3.5 Flash"),
    ModelChoice("gemini-3.1-pro-preview", "Deeper analysis", "Gemini 3.1 Pro"),
    ModelChoice("gemini-3.5-flash-lite", "Fast & light", "Gemini 3.5 Flash Lite"),
    ModelChoice("gemma-4-31b-it", "Gemma 4 31B", "Open model"),
)

fun modelName(id: String): String = Models.firstOrNull { it.id == id }?.name ?: id

@Composable
fun ModelPill(model: String, onModel: (String) -> Unit) {
    val p = LocalPal.current
    var open by remember { mutableStateOf(false) }
    val options = remember(model) {
        if (Models.any { it.id == model }) Models
        else listOf(ModelChoice(model, model, "Custom model ID")) + Models
    }
    Box {
        Row(
            Modifier.clip(RoundedCornerShape(20.dp))
                .background(if (open) p.chip else Color.Transparent)
                .clickable { open = true }
                .padding(14.dp, 10.dp),
            verticalAlignment = CenterVertically,
        ) {
            Text(modelName(model), color = p.text, fontSize = 15.sp)
            Icon(
                if (open) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown,
                null,
                tint = p.text,
            )
        }
        DropdownMenu(open, { open = false }, containerColor = p.input, shape = RoundedCornerShape(20.dp)) {
            options.forEach { choice ->
                DropdownMenuItem(
                    {
                        Column {
                            Text(choice.name, color = p.text)
                            Text(choice.description, color = p.sub, fontSize = 14.sp)
                        }
                    },
                    { onModel(choice.id); open = false },
                    leadingIcon = {
                        if (choice.id == model) Icon(Icons.Outlined.Check, null, tint = p.text)
                        else Spacer(Modifier.size(24.dp))
                    },
                )
            }
        }
    }
}

@Composable
fun ModePill(mode: String, onMode: (String) -> Unit) {
    val p = LocalPal.current
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        listOf("chat" to "Chat", "task" to "Task").forEach { (id, label) ->
            Row(
                Modifier.clip(RoundedCornerShape(20.dp))
                    .background(if (mode == id) p.chip else Color.Transparent)
                    .clickable { onMode(id) }
                    .padding(14.dp, 8.dp),
                verticalAlignment = CenterVertically,
            ) {
                if (id == "task") {
                    Icon(Icons.Outlined.Bolt, null, tint = if (mode == id) p.text else p.sub, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                }
                Text(label, color = if (mode == id) p.text else p.sub, fontSize = 14.sp)
            }
        }
    }
}

@Composable
fun Composer(
    draft: String,
    onDraft: (String) -> Unit,
    model: String,
    onModel: (String) -> Unit,
    onSend: (String) -> Unit,
    onImport: () -> Unit,
    onConnectRepository: () -> Unit,
    busy: Boolean,
) {
    val p = LocalPal.current
    val attachments = RuntimeState.pendingAttachments
    Column(Modifier.fillMaxWidth()) {
        if (attachments.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                attachments.forEach { attachment ->
                    AttachmentCard(attachment, onRemove = {
                        RuntimeState.removePendingAttachment(attachment.name)
                    })
                }
            }
        }
        Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(32.dp)).background(p.input)
            .padding(horizontal = 8.dp, vertical = 10.dp),
        verticalAlignment = CenterVertically,
    ) {
        Box {
            var addMenu by remember { mutableStateOf(false) }
            IconButton({ addMenu = true }) { Icon(Icons.Outlined.Add, "Add", tint = p.text) }
            DropdownMenu(
                addMenu,
                { addMenu = false },
                containerColor = p.input,
                shape = RoundedCornerShape(18.dp),
            ) {
                DropdownMenuItem(
                    { Text("Add file") },
                    { addMenu = false; onImport() },
                    leadingIcon = { Icon(Icons.Outlined.AttachFile, null, tint = p.text) },
                )
                DropdownMenuItem(
                    {
                        Column {
                            Text("Connect repository", color = if (GithubStore.connected) p.text else p.sub)
                            Text(
                                if (GithubStore.connected) "Use an isolated GitHub workspace"
                                else "Sign in with GitHub first",
                                color = p.sub,
                                fontSize = 11.sp,
                            )
                        }
                    },
                    { addMenu = false; onConnectRepository() },
                    enabled = GithubStore.connected,
                    leadingIcon = {
                        GithubIcon(20.dp, if (GithubStore.connected) p.text else p.sub)
                    },
                )
            }
        }
        Box(Modifier.weight(1f)) {
            if (draft.isEmpty()) Text("Ask Gemini", color = p.sub, fontSize = 18.sp)
            BasicTextField(
                draft,
                onDraft,
                Modifier.fillMaxWidth(),
                textStyle = TextStyle(color = p.text, fontSize = 18.sp),
                cursorBrush = SolidColor(p.text),
            )
        }
        ModelPill(model, onModel)
        IconButton(
            { if (draft.isNotBlank() && !busy) onSend(draft) },
            enabled = draft.isNotBlank() && !busy,
        ) {
            Icon(Icons.Outlined.Send, "Send", tint = if (draft.isNotBlank() && !busy) p.text else p.sub)
        }
        }
    }
}

@Composable
fun UserBox(t: Turn) {
    val p = LocalPal.current
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        if (t.attachments.isNotEmpty()) {
            Row(
                Modifier.widthIn(max = 520.dp).horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            ) {
                t.attachments.forEach { AttachmentCard(it, onRemove = null) }
            }
            Spacer(Modifier.height(6.dp))
        }
        Text(
            t.q,
            Modifier.widthIn(max = 520.dp).clip(RoundedCornerShape(24.dp))
                .background(p.bubble).padding(18.dp, 12.dp),
            color = p.text,
            fontSize = 16.sp,
        )
    }
}

@Composable
fun LiveStatus(t: Turn) {
    val p = LocalPal.current
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(t.statusStartedAt) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1000)
        }
    }
    val seconds = ((now - t.statusStartedAt) / 1000).coerceAtLeast(0)
    val elapsed = if (seconds >= 2) " · ${seconds}s" else ""
    StatusText(t.status + elapsed + "…")
    if (t.statusDetail.isNotBlank()) {
        Text(
            t.statusDetail,
            color = p.sub,
            fontSize = 12.sp,
            maxLines = 1,
            modifier = Modifier.padding(top = 2.dp),
        )
    }
}

@Composable
fun GeminiBox(t: Turn, actions: UiActions, onRetry: (String) -> Unit) {
    val p = LocalPal.current
    Row(Modifier.fillMaxWidth()) {
        Box(Modifier.size(40.dp), Alignment.Center) {
            if (t.phase < 2 && MotionOn) OrbitDots(40.dp) else GeminiStar(26.dp)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f).padding(top = 8.dp)) {
            if (t.phase < 2) {
                LiveStatus(t)
                if (t.text.isNotBlank()) {
                    Spacer(Modifier.height(8.dp))
                    MarkdownText(t.text, color = p.text, onLink = actions::webPreview)
                }
            } else {
                MarkdownText(t.text, color = p.text, onLink = actions::webPreview)
            }
            if (t.phase == 2) {
                Row(Modifier.padding(top = 8.dp)) {
                    IconButton({ actions.copyText(t.text) }) {
                        Icon(Icons.Outlined.ContentCopy, "Copy response", tint = p.sub)
                    }
                    IconButton({ actions.shareText(t.text) }) {
                        Icon(Icons.Outlined.Share, "Share response", tint = p.sub)
                    }
                    IconButton({ onRetry(t.q) }) {
                        Icon(Icons.Outlined.Refresh, "Regenerate", tint = p.sub)
                    }
                }
            }
        }
    }
}

@Composable
fun ChatScreen(
    turns: MutableList<Turn>,
    model: String,
    onModel: (String) -> Unit,
    mode: String,
    onMode: (String) -> Unit,
    draft: String,
    onDraft: (String) -> Unit,
    onSend: (String) -> Unit,
    onImport: () -> Unit,
    onConnectRepository: () -> Unit,
    onRetry: (String) -> Unit,
    busy: Boolean,
    actions: UiActions,
) {
    val p = LocalPal.current
    val send = { q: String -> onSend(q); Unit }
    Box(Modifier.fillMaxSize(), Alignment.TopCenter) {
        if (turns.isEmpty()) {
            Column(
                Modifier.widthIn(max = 760.dp).fillMaxSize().padding(24.dp),
                Arrangement.Center,
                Alignment.CenterHorizontally,
            ) {
                Text("Where should we start?", color = p.text, fontSize = 34.sp)
                Spacer(Modifier.height(24.dp))
                Row(Modifier.fillMaxWidth(), Arrangement.Center) { ModePill(mode, onMode) }
                if (mode == "task") {
                    Text(
                        "Task mode can edit files and run tools in the workspace.",
                        color = p.sub,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
                Spacer(Modifier.height(16.dp))
                LiveTaskList()
                LiveQuestion(actions)
                Composer(draft, onDraft, model, onModel, send, onImport, onConnectRepository, busy)
                Spacer(Modifier.height(24.dp))
                listOf(
                    Icons.Outlined.Newspaper to "Send me a 5-minute morning briefing",
                    Icons.Outlined.FitnessCenter to "Build a fitness plan that fits my week",
                    Icons.Outlined.MenuBook to "Walk me through basic guitar chords",
                ).forEach { (ic, s) ->
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable { send(s) }
                            .padding(horizontal = 40.dp, vertical = 14.dp),
                        verticalAlignment = CenterVertically,
                    ) {
                        Icon(ic, null, tint = p.text)
                        Spacer(Modifier.width(16.dp))
                        Text(s, color = p.text, fontSize = 16.sp)
                    }
                }
            }
        } else {
            Column(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
                val ls = rememberLazyListState()
                LaunchedEffect(turns.size, turns.lastOrNull()?.text?.length) {
                    ls.animateScrollToItem(turns.size * 2 - 1)
                }
                LazyColumn(
                    Modifier.weight(1f).padding(horizontal = 20.dp),
                    ls,
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                    contentPadding = PaddingValues(vertical = 24.dp),
                ) {
                    turns.forEach { t ->
                        item { UserBox(t) }
                        item { GeminiBox(t, actions, onRetry) }
                    }
                }
                Column(Modifier.padding(16.dp)) {
                    LiveTaskList()
                    LiveQuestion(actions)
                    Row(Modifier.fillMaxWidth(), Arrangement.Start) { ModePill(mode, onMode) }
                    if (mode == "task") {
                        Text(
                            "Task mode can edit files and run tools in the workspace.",
                            color = p.sub,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(start = 12.dp, top = 2.dp),
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    Composer(draft, onDraft, model, onModel, send, onImport, onConnectRepository, busy)
                }
            }
        }
    }
}
