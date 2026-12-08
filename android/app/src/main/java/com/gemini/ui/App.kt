package com.gemini.ui

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Alignment
import androidx.compose.ui.Alignment.Companion.CenterVertically
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.*
import dev.geminicli.android.AgentQuestionStore
import dev.geminicli.android.AgentTaskStore
import dev.geminicli.android.ChatStore
import dev.geminicli.android.ProfileStore
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.SavedChat
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.UiActions
import dev.geminicli.android.UiAppearance
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.URL

data class Dest(val route: String, val label: String, val icon: ImageVector)

@Suppress("ProduceStateDoesNotAssignValue")
@Composable
private fun RemoteProfileImage(url: String) {
    val bitmap by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, url) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                URL(url).openStream().use { BitmapFactory.decodeStream(it)?.asImageBitmap() }
            }.getOrNull()
        }
    }
    val image = bitmap
    if (image != null) {
        Image(image, "Profile", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    } else {
        Text("?", color = Color(0xFFD2E3FC), fontSize = 18.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold)
    }
}

@Composable
fun Avatar(actions: UiActions, onAccount: () -> Unit) {
    val p = LocalPal.current
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.size(32.dp).clip(CircleShape)
                .background(Color.Black)
                .border(1.dp, Color(0xFF3C4043), CircleShape)
                .clickable { open = true }
                .semantics { contentDescription = "Profile" },
            Alignment.Center,
        ) {
            if (ProfileStore.signedIn && ProfileStore.pictureUrl.isNotBlank()) {
                RemoteProfileImage(ProfileStore.pictureUrl)
            } else {
                Text(
                    "?",
                    color = Color(0xFFD2E3FC),
                    fontSize = 18.sp,
                    fontWeight = androidx.compose.ui.text.font.FontWeight.Bold,
                )
            }
        }
        DropdownMenu(open, { open = false }, containerColor = p.input) {
            if (ProfileStore.signedIn) {
                DropdownMenuItem(
                    {
                        Column {
                            Text(
                                ProfileStore.name.ifBlank { "Google account" },
                                color = p.text,
                            )
                            if (ProfileStore.email.isNotBlank()) {
                                Text(ProfileStore.email, color = p.sub, fontSize = 12.sp)
                            }
                        }
                    },
                    {},
                    enabled = false,
                )
                DropdownMenuItem(
                    { Text("Google account") },
                    { open = false; onAccount() },
                    leadingIcon = { Icon(Icons.Outlined.AccountCircle, null) },
                )
                DropdownMenuItem(
                    { Text("Sign out") },
                    { open = false; actions.signOut() },
                    leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Logout, null) },
                )
            } else {
                DropdownMenuItem(
                    { Text("Sign in with Google") },
                    { open = false; actions.startGoogleSignIn() },
                    leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Login, null) },
                )
                DropdownMenuItem(
                    { Text("Google account settings") },
                    { open = false; onAccount() },
                    leadingIcon = { Icon(Icons.Outlined.AccountCircle, null) },
                )
            }
        }
    }
}

private data class OverviewStats(
    val root: String,
    val files: Int,
    val bytes: Long,
    val languages: List<Pair<String, Int>>,
    val recent: List<String>,
    val branch: String,
)

@Composable
private fun RustbucketOverviewDialog(onClose: () -> Unit) {
    val context = LocalContext.current
    var stats by remember { mutableStateOf<OverviewStats?>(null) }
    LaunchedEffect(Unit) {
        stats = withContext(Dispatchers.IO) {
            val root = dev.geminicli.android.WorkspaceFiles.root(context)
            val skip = setOf(".git", ".gemini", "node_modules", "build", ".gradle", "target", ".idea")
            val counts = HashMap<String, Int>()
            var files = 0
            var bytes = 0L
            val recent = ArrayList<Pair<Long, String>>()
            if (root.isDirectory) {
                root.walkTopDown().onEnter { it == root || it.name !in skip }.filter { it.isFile }.take(8000).forEach { file ->
                    files++
                    bytes += file.length()
                    val ext = file.extension.lowercase().ifBlank { "none" }
                    counts[ext] = (counts[ext] ?: 0) + 1
                    recent += file.lastModified() to file.relativeTo(root).path
                }
            }
            val branch = runCatching {
                java.io.File(root, ".git/HEAD").readText().trim().removePrefix("ref: refs/heads/")
            }.getOrDefault("not a git repository")
            OverviewStats(
                root.absolutePath,
                files,
                bytes,
                counts.entries.sortedByDescending { it.value }.take(8).map { it.key to it.value },
                recent.sortedByDescending { it.first }.take(8).map { it.second },
                branch,
            )
        }
    }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Rustbucket overview") },
        text = {
            val value = stats
            if (value == null) {
                Text("Reading the workspace…", color = LocalPal.current.sub)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(value.root, color = LocalPal.current.sub, fontSize = 12.sp)
                    Text("Branch: ${value.branch}", color = LocalPal.current.text, fontSize = 13.sp)
                    Text("${value.files} files · ${value.bytes / 1024} KB", color = LocalPal.current.text, fontSize = 13.sp)
                    if (value.languages.isNotEmpty()) {
                        Text(
                            value.languages.joinToString(" · ") { "${it.first} ${it.second}" },
                            color = LocalPal.current.sub,
                            fontSize = 12.sp,
                        )
                    }
                    if (value.recent.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text("Recently changed", color = LocalPal.current.text, fontSize = 13.sp)
                        value.recent.forEach { Text(it, color = LocalPal.current.sub, fontSize = 12.sp) }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("Close") } },
    )
}

@Composable
fun RailBtn(i: ImageVector, sel: Boolean, click: () -> Unit) {
    val p = LocalPal.current
    Box(
        Modifier.size(48.dp).clip(CircleShape)
            .background(if (sel) p.input else Color.Transparent)
            .clickable(onClick = click),
        Alignment.Center,
    ) { Icon(i, null, tint = p.text) }
}

@Composable
private fun AppMenu(
    turns: List<Turn>,
    onNewChat: () -> Unit,
    onClear: () -> Unit,
    onSettings: () -> Unit,
    onTerminal: () -> Unit,
    actions: UiActions,
) {
    val p = LocalPal.current
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton({ open = true }) {
            Icon(Icons.Outlined.MoreVert, null, tint = p.text)
        }
        DropdownMenu(
            open,
            { open = false },
            containerColor = p.input,
            shape = RoundedCornerShape(20.dp),
        ) {
            DropdownMenuItem(
                { Text("New chat") },
                { onNewChat(); open = false },
                leadingIcon = { Icon(Icons.Outlined.AddComment, null) },
            )
            DropdownMenuItem(
                { Text("Copy last response") },
                { actions.copyText(turns.lastOrNull()?.text.orEmpty()); open = false },
                leadingIcon = { Icon(Icons.Outlined.ContentCopy, null) },
            )
            DropdownMenuItem(
                { Text("Clear chat") },
                { onClear(); open = false },
                leadingIcon = { Icon(Icons.Outlined.DeleteSweep, null) },
            )
            DropdownMenuItem(
                { Text("Open terminal") },
                { onTerminal(); open = false },
                leadingIcon = { Icon(Icons.Outlined.Terminal, null) },
            )
            DropdownMenuItem(
                { Text("Settings") },
                { onSettings(); open = false },
                leadingIcon = { Icon(Icons.Outlined.Settings, null) },
            )
            DropdownMenuItem(
                { Text("Restart app") },
                { actions.restartApp(); open = false },
                leadingIcon = { Icon(Icons.Outlined.RestartAlt, null) },
            )
            DropdownMenuItem(
                { Text("Exit") },
                { actions.exitApp(); open = false },
                leadingIcon = { Icon(Icons.Outlined.PowerSettingsNew, null) },
            )
        }
    }
}

@Composable
fun GeminiApp(actions: UiActions) {
    val context = LocalContext.current
    val state = RuntimeState
    if (!state.ready) {
        LaunchScreen(state.lastError, actions)
        return
    }

    var mode by remember { mutableStateOf(SettingsStore.themeMode(context)) }
    var appearance by remember { mutableStateOf(SettingsStore.appearance(context)) }
    var anim by remember { mutableStateOf(SettingsStore.motion(context)) }
    var chatMode by remember { mutableStateOf(SettingsStore.mode(context)) }
    SideEffect { MotionOn = anim }
    val dark = when (mode) {
        0 -> true
        1 -> false
        else -> isSystemInDarkTheme()
    }

    GeminiTheme(dark, appearance, rustbucket = chatMode == "rustbucket") {
        val p = LocalPal.current
        var route by remember { mutableStateOf("chat") }
        val turns = remember { mutableStateListOf<Turn>() }
        var draft by remember { mutableStateOf("") }
        var modelId by remember { mutableStateOf(SettingsStore.model(context)) }
        var history by remember { mutableStateOf(ChatStore.load(context)) }
        var saveHistory by remember { mutableStateOf(SettingsStore.saveHistory(context)) }
        val scope = rememberCoroutineScope()
        val chat = remember { ChatController(context, scope) }
        var setupDone by remember { mutableStateOf(SettingsStore.setupComplete(context)) }
        var overviewOpen by remember { mutableStateOf(false) }

        LaunchedEffect(chatMode) {
            if (chatMode == "rustbucket" && RustbucketModels.none { it.id == modelId }) {
                modelId = RustbucketModels.first().id
                SettingsStore.setModel(context, modelId)
            }
        }

        fun refreshHistory() {
            history = ChatStore.load(context)
        }

        fun newChat() {
            chat.newChat(turns)
            turns.clear()
            draft = ""
            RuntimeState.clearPendingAttachments()
            AgentTaskStore.clear(context)
            AgentQuestionStore.clear(context)
            refreshHistory()
        }

        fun openChat(saved: SavedChat) {
            RuntimeState.clearPendingAttachments()
            chat.open(saved, turns)
            modelId = saved.model
            chatMode = saved.mode
            SettingsStore.setModel(context, saved.model)
            SettingsStore.setMode(context, saved.mode)
            draft = ""
            route = "chat"
        }

        fun deleteChat(saved: SavedChat) {
            if (chat.currentId() == saved.id) chat.deleteCurrent(turns)
            else {
                ChatStore.delete(context, saved.id)
                dev.geminicli.android.ChatWorkspace.delete(context, saved.id)
            }
            refreshHistory()
        }

        fun clearChats() {
            ChatStore.clear(context)
            dev.geminicli.android.ChatWorkspace.clear(context)
            chat.newChat(emptyList())
            turns.clear()
            draft = ""
            RuntimeState.clearPendingAttachments()
            AgentTaskStore.clear(context)
            AgentQuestionStore.clear(context)
            refreshHistory()
        }

        fun usePrompt(prompt: String) {
            chat.newChat(turns)
            turns.clear()
            RuntimeState.clearPendingAttachments()
            AgentTaskStore.clear(context)
            AgentQuestionStore.clear(context)
            draft = prompt
            route = "chat"
            refreshHistory()
        }

        fun send(text: String) {
            if (chat.busy) return
            val prompt = text.trim()
            if (prompt.isEmpty()) return
            val pending = RuntimeState.pendingAttachments
            draft = ""
            RuntimeState.clearPendingAttachments()
            chat.send(prompt, pending, turns, chatMode)
        }

        LaunchedEffect(chat.busy) {
            if (!chat.busy) refreshHistory()
        }
        LaunchedEffect(RuntimeState.historyRevision) {
            refreshHistory()
        }
        LaunchedEffect(route) {
            if (route == "search" || route == "activity") refreshHistory()
        }

        val dests = listOf(
            Dest("chat", "New chat", Icons.Outlined.Edit),
            Dest("search", "Search", Icons.Outlined.Search),
            Dest("gems", "Gems", Icons.Outlined.Apps),
            Dest("create", "Create", Icons.Outlined.Brush),
            Dest("activity", "Activity", Icons.Outlined.History),
            Dest("learning", "Learning", Icons.Outlined.School),
        )
        fun nav(d: String) {
            if (d == "chat") newChat()
            route = d
        }
        val backToSettings: () -> Unit = { route = "settings" }
        val settingsRoutes = remember {
            setOf(
                "appearance", "language", "model", "apiKey", "account", "github", "approval",
                "privacy", "workspace", "shell", "terminal", "rustbucket", "backend", "about",
            )
        }
        BackHandler(enabled = route != "chat") {
            route = if (route in settingsRoutes) "settings" else "chat"
        }
        if (!setupDone) {
            SetupWizard(actions) { setupDone = true }
            return@GeminiTheme
        }
        if (overviewOpen) RustbucketOverviewDialog { overviewOpen = false }
        val content: @Composable () -> Unit = {
            when (route) {
                "chat" -> ChatScreen(
                    turns = turns,
                    model = modelId,
                    onModel = {
                        modelId = it
                        SettingsStore.setModel(context, it)
                    },
                    mode = chatMode,
                    onMode = {
                        chatMode = it
                        SettingsStore.setMode(context, it)
                    },
                    draft = draft,
                    onDraft = { draft = it },
                    onSend = { send(it) },
                    onImport = { actions.importFile() },
                    onConnectRepository = { actions.connectRepository() },
                    onRetry = { chat.retry(it, turns, chatMode) },
                    busy = chat.busy,
                    onStop = { chat.cancel(turns) },
                    actions = actions,
                )
                "search" -> SearchScreen(history, { openChat(it) }, { deleteChat(it) })
                "gems" -> GemsScreen { usePrompt(it) }
                "create" -> CreateScreen { usePrompt(it) }
                "activity" -> ActivityScreen(
                    history,
                    { openChat(it) },
                    { deleteChat(it) },
                    { clearChats() },
                    saveHistory,
                    {
                        saveHistory = it
                        SettingsStore.setSaveHistory(context, it)
                    },
                )
                "learning" -> LearningScreen { usePrompt(it) }
                "settings" -> SettingsScreen({ route = it }, state, actions)
                "appearance" -> AppearanceScreen(
                    mode,
                    { mode = it; SettingsStore.setThemeMode(context, it) },
                    appearance,
                    {
                        appearance = it
                        SettingsStore.setAppearance(context, it)
                    },
                    anim,
                    { anim = it; SettingsStore.setMotion(context, it); MotionOn = it },
                    backToSettings,
                )
                "language" -> LanguageScreen(backToSettings)
                "rustbucket" -> RustbucketSettingsScreen(backToSettings) { route = it }
                "model" -> ModelSettingsScreen(backToSettings)
                "apiKey" -> ApiKeyScreen(backToSettings)
                "account" -> AccountScreen(backToSettings, actions)
                "github" -> GithubScreen(backToSettings, actions)
                "approval" -> ApprovalScreen(backToSettings)
                "privacy" -> PrivacyScreen(backToSettings, actions, { clearChats() })
                "workspace" -> WorkspaceScreen(backToSettings, actions)
                "shell" -> ShellToolsScreen(backToSettings)
                "terminal" -> TerminalScreen(backToSettings, actions)
                "backend" -> BackendScreen(backToSettings, state)
                else -> AboutScreen(backToSettings, actions)
            }
        }
        BoxWithConstraints(
            Modifier.fillMaxSize().pageBg(p, route == "chat" && turns.isEmpty())
                .systemBarsPadding(),
        ) {
            if (maxWidth >= 600.dp) {
                Row {
                    Column(
                        Modifier.width(72.dp).fillMaxHeight().padding(vertical = 16.dp),
                        Arrangement.spacedBy(8.dp),
                        Alignment.CenterHorizontally,
                    ) {
                        GeminiStar(30.dp)
                        Spacer(Modifier.height(12.dp))
                        dests.forEach { RailBtn(it.icon, route == it.route) { nav(it.route) } }
                        Spacer(Modifier.weight(1f))
                        RailBtn(
                            Icons.Outlined.Settings,
                            route in settingsRoutes || route == "settings",
                        ) { route = "settings" }
                        Avatar(actions) { route = "account" }
                    }
                    Column(Modifier.weight(1f)) {
                        Row(
                            Modifier.fillMaxWidth().padding(16.dp),
                            Arrangement.End,
                            CenterVertically,
                        ) {
                            if (chatMode == "rustbucket") {
                                IconButton({ overviewOpen = true }) {
                                    Icon(Icons.Outlined.Analytics, "Rustbucket overview", tint = p.accent)
                                }
                            }
                            Avatar(actions) { route = "account" }
                            Spacer(Modifier.width(8.dp))
                            AppMenu(
                                turns,
                                ::newChat,
                                { chat.newChat(turns); turns.clear(); draft = ""; refreshHistory() },
                                { route = "settings" },
                                { route = "terminal" },
                                actions,
                            )
                        }
                        Box(Modifier.weight(1f)) { content() }
                    }
                }
            } else {
                val ds = rememberDrawerState(DrawerValue.Closed)
                val sc = rememberCoroutineScope()
                ModalNavigationDrawer(
                    {
                        ModalDrawerSheet(drawerContainerColor = p.input) {
                            Row(
                                Modifier.padding(24.dp),
                                verticalAlignment = CenterVertically,
                            ) {
                                GeminiStar(28.dp)
                                Spacer(Modifier.width(12.dp))
                                Text(if (chatMode == "rustbucket") "Rustbucket" else "Gemini", fontSize = 22.sp, color = p.text)
                            }
                            (dests + Dest("settings", "Settings", Icons.Outlined.Settings))
                                .forEach { d ->
                                    NavigationDrawerItem(
                                        { Text(d.label) },
                                        route == d.route,
                                        { nav(d.route); sc.launch { ds.close() } },
                                        Modifier.padding(horizontal = 12.dp),
                                        icon = { Icon(d.icon, null) },
                                    )
                                }
                        }
                    },
                    drawerState = ds,
                ) {
                    Column {
                        Row(
                            Modifier.fillMaxWidth().padding(8.dp),
                            verticalAlignment = CenterVertically,
                        ) {
                            IconButton({ sc.launch { ds.open() } }) {
                                Icon(Icons.Outlined.Menu, null, tint = p.text)
                            }
                            Text(if (chatMode == "rustbucket") "Rustbucket" else "Gemini", fontSize = 20.sp, color = p.text)
                            Spacer(Modifier.weight(1f))
                            if (chatMode == "rustbucket") {
                                IconButton({ overviewOpen = true }) {
                                    Icon(Icons.Outlined.Analytics, "Rustbucket overview", tint = p.accent)
                                }
                            }
                            Avatar(actions) { route = "account" }
                            AppMenu(
                                turns,
                                ::newChat,
                                { chat.newChat(turns); turns.clear(); draft = ""; refreshHistory() },
                                { route = "settings" },
                                { route = "terminal" },
                                actions,
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Box(Modifier.weight(1f)) { content() }
                        if (dests.any { it.route == route }) {
                            NavigationBar(containerColor = p.input, tonalElevation = 0.dp) {
                                dests.take(5).forEach { d ->
                                    NavigationBarItem(
                                        selected = route == d.route,
                                        onClick = { nav(d.route) },
                                        icon = { Icon(d.icon, d.label) },
                                        label = { Text(d.label, fontSize = 10.sp) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            RepositoryPickerDialog(actions)
            actions.webPreviewUrl?.let { WebPreviewDialog(it, actions) }
            RuntimeState.previewFilePath?.let { FilePreviewDialog(it, actions) }
        }
    }
}

@Composable
private fun LaunchScreen(error: String?, actions: UiActions) {
    GeminiTheme(true) {
        val p = LocalPal.current
        Box(
            Modifier.fillMaxSize().pageBg(p, true).systemBarsPadding(),
            Alignment.Center,
        ) {
            Column(
                Modifier.padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                GeminiStar(56.dp)
                Spacer(Modifier.height(20.dp))
                if (error == null) {
                    Text("Starting Gemini CLI…", color = p.text, fontSize = 18.sp)
                    Spacer(Modifier.height(16.dp))
                    CircularProgressIndicator(color = p.accent, strokeWidth = 2.dp)
                } else {
                    Text("Gemini CLI could not start", color = p.text, fontSize = 20.sp)
                    Spacer(Modifier.height(8.dp))
                    Text(error, color = p.sub, fontSize = 14.sp)
                    Spacer(Modifier.height(18.dp))
                    Button({ actions.restartApp() }) { Text("Restart app") }
                }
            }
        }
    }
}
