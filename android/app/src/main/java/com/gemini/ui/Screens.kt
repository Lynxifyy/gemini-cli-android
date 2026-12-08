package com.gemini.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Alignment.Companion.CenterVertically
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.*
import dev.geminicli.android.BuildConfig
import dev.geminicli.android.ChatClient
import dev.geminicli.android.ChatStore
import dev.geminicli.android.ChatWorkspace
import dev.geminicli.android.GithubStore
import dev.geminicli.android.ProfileStore
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.SavedChat
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.ToolEnvironment
import dev.geminicli.android.UiAppearance
import dev.geminicli.android.UiActions
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.launch

@Composable
fun Page(title: String, back: (() -> Unit)? = null, c: @Composable ColumnScope.() -> Unit) {
    val p = LocalPal.current
    Box(Modifier.fillMaxSize(), Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 760.dp).fillMaxSize().verticalScroll(rememberScrollState())
                .padding(20.dp, 16.dp),
        ) {
            Row(verticalAlignment = CenterVertically) {
                back?.let { IconButton(it) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, null, tint = p.text) } }
                Text(title, fontSize = 30.sp, color = p.text)
            }
            Spacer(Modifier.height(16.dp))
            c()
        }
    }
}

@Composable
fun Head(t: String) = Text(
    t,
    Modifier.padding(12.dp, 20.dp, 0.dp, 6.dp),
    color = LocalPal.current.sub,
    fontSize = 14.sp,
)

@Composable
fun Item(
    icon: ImageVector,
    title: String,
    sub: String? = null,
    onClick: () -> Unit = {},
    end: @Composable () -> Unit = {},
) {
    val p = LocalPal.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick)
            .padding(12.dp, 14.dp),
        verticalAlignment = CenterVertically,
    ) {
        Icon(icon, null, tint = p.sub)
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = p.text, fontSize = 16.sp)
            sub?.let { Text(it, color = p.sub, fontSize = 14.sp) }
        }
        end()
    }
}

@Composable
fun Nav(icon: ImageVector, title: String, sub: String? = null, go: () -> Unit) =
    Item(icon, title, sub, go) { Icon(Icons.Outlined.ChevronRight, null, tint = LocalPal.current.sub) }

@Composable
fun ToggleRow(
    icon: ImageVector,
    title: String,
    sub: String? = null,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Item(icon, title, sub, { onCheckedChange(!checked) }) {
        Switch(checked, onCheckedChange)
    }
}

@Composable
fun Opt(title: String, sub: String?, sel: Boolean, click: () -> Unit) {
    val p = LocalPal.current
    Item(Icons.Outlined.Circle, title, sub, click) {
        if (sel) Icon(Icons.Outlined.Check, null, tint = p.accent)
    }
}

private fun date(ts: Long): String =
    if (ts <= 0) "Unknown date"
    else SimpleDateFormat("MMM d, HH:mm", Locale.getDefault()).format(Date(ts))

private fun preview(chat: SavedChat): String =
    chat.preview.ifBlank { "${chat.turns.size} turns" }

@Composable
fun SearchScreen(chats: List<SavedChat>, onOpen: (SavedChat) -> Unit, onDelete: (SavedChat) -> Unit) {
    var query by remember { mutableStateOf("") }
    val results = remember(query, chats) {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) chats
        else chats.filter { chat ->
            chat.title.lowercase().contains(needle) ||
                chat.turns.any {
                    it.prompt.lowercase().contains(needle) ||
                        it.answer.lowercase().contains(needle)
                }
        }
    }
    Page("Search") {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth(),
            placeholder = { Text("Search saved chats") },
            leadingIcon = { Icon(Icons.Outlined.Search, null) },
            singleLine = true,
        )
        Head(if (query.isBlank()) "Saved chats" else "${results.size} results")
        if (results.isEmpty()) {
            Text(
                if (chats.isEmpty()) "No saved chats yet. Start a chat and it will appear here."
                else "No chats match \"$query\".",
                color = LocalPal.current.sub,
                fontSize = 14.sp,
                modifier = Modifier.padding(12.dp),
            )
        }
        results.forEach { chat ->
            Item(
                Icons.Outlined.ChatBubbleOutline,
                chat.title.ifBlank { "Untitled chat" },
                "${date(chat.updatedAt)} · ${preview(chat)}",
                { onOpen(chat) },
            ) {
                IconButton({ onDelete(chat) }) {
                    Icon(Icons.Outlined.DeleteOutline, "Delete chat", tint = LocalPal.current.sub)
                }
            }
        }
    }
}

data class PromptStarter(
    val icon: ImageVector,
    val title: String,
    val description: String,
    val prompt: String,
)

@Composable
private fun StarterGrid(items: List<PromptStarter>, onUse: (String) -> Unit) {
    val p = LocalPal.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items.chunked(2).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                row.forEach { item ->
                    Column(
                        Modifier.weight(1f).clip(RoundedCornerShape(20.dp)).background(p.input)
                            .clickable { onUse(item.prompt) }.padding(18.dp),
                    ) {
                        Icon(item.icon, null, tint = p.accent)
                        Spacer(Modifier.height(24.dp))
                        Text(item.title, color = p.text, fontSize = 16.sp)
                        Text(item.description, color = p.sub, fontSize = 13.sp)
                    }
                }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun GemsScreen(onUse: (String) -> Unit) {
    Page("Gems") {
        Text(
            "Prompt starters. Pick one to load it into the composer, then edit and send.",
            color = LocalPal.current.sub,
            fontSize = 14.sp,
        )
        Head("Built-in starters")
        StarterGrid(
            listOf(
                PromptStarter(Icons.Outlined.AutoStories, "Storybook", "Write an illustrated story", "Write a short illustrated storybook for a child about a brave little robot. Include the full text and an illustration prompt for each page."),
                PromptStarter(Icons.Outlined.Lightbulb, "Brainstormer", "Generate and rank ideas", "Brainstorm 10 original ideas for a weekend project. Rank them by effort and impact, then recommend one."),
                PromptStarter(Icons.Outlined.Work, "Career guide", "Plan your next move", "Help me plan my next career move. Ask for my current role and goals, then give a 90-day plan."),
                PromptStarter(Icons.Outlined.Code, "Coding partner", "Build and debug code", "Act as a coding partner. I will describe a bug or feature; ask for the minimum context, then propose a patch and tests."),
                PromptStarter(Icons.Outlined.School, "Learning coach", "Study smarter", "Create a 7-day study plan for a topic I choose. Include daily goals, practice exercises, and a final self-test."),
                PromptStarter(Icons.Outlined.Edit, "Writing editor", "Polish your drafts", "Edit the text I paste next. Preserve my voice, fix clarity and grammar, and list the most important changes."),
            ),
            onUse,
        )
    }
}

@Composable
fun CreateScreen(onUse: (String) -> Unit) {
    Page("Create") {
        Text(
            "These starters turn a request into a structured Gemini CLI task.",
            color = LocalPal.current.sub,
            fontSize = 14.sp,
        )
        Head("Starters")
        StarterGrid(
            listOf(
                PromptStarter(Icons.Outlined.TravelExplore, "Deep research", "Multi-step report", "Research this topic in depth: [topic]. Produce a structured report with sources, open questions, and a short executive summary."),
                PromptStarter(Icons.Outlined.Description, "Draft a document", "From an outline", "Draft a clear document from this outline: [outline]. Use headings, short paragraphs, and a summary at the end."),
                PromptStarter(Icons.Outlined.Code, "Build a prototype", "Working code", "Build a small working prototype for: [idea]. Keep it minimal, include run instructions, and verify it runs."),
                PromptStarter(Icons.Outlined.Dashboard, "Analyze data", "Find the signal", "Analyze the data I provide. Describe the columns, find trends and outliers, and recommend next steps."),
                PromptStarter(Icons.Outlined.SportsEsports, "Minecraft research", "Build a real pack or mod", "Run `game minecraft` first, then do heavy, version-specific research for my Minecraft task. Build the files, zip them with `mkzip`, and verify the layout. Task: [describe your Minecraft idea]."),
            ),
            onUse,
        )
    }
}

@Composable
fun LearningScreen(onUse: (String) -> Unit) {
    Page("Guided learning") {
        Text(
            "Pick a subject to load a study prompt into the composer.",
            color = LocalPal.current.sub,
            fontSize = 14.sp,
        )
        Head("Subjects")
        StarterGrid(
            listOf(
                PromptStarter(Icons.Outlined.Functions, "Math", "Step by step", "Teach me this math topic step by step: [topic]. Start with a worked example, then give me three practice problems with answers."),
                PromptStarter(Icons.Outlined.Science, "Science", "Explore concepts", "Explain this science concept with a simple model, a real-world example, and a short quiz: [concept]."),
                PromptStarter(Icons.Outlined.Translate, "Languages", "Practice speaking", "Practice [language] with me. Start a short dialogue at my level, correct my mistakes gently, and give me five useful phrases."),
                PromptStarter(Icons.Outlined.Code, "Programming", "Learn by doing", "Teach me [programming topic] by building a tiny project. Give me the code in small steps and an exercise after each step."),
            ),
            onUse,
        )
    }
}

@Composable
fun ActivityScreen(
    chats: List<SavedChat>,
    onOpen: (SavedChat) -> Unit,
    onDelete: (SavedChat) -> Unit,
    onClear: () -> Unit,
    saveHistory: Boolean,
    onSaveHistory: (Boolean) -> Unit,
) {
    var confirmClear by remember { mutableStateOf(false) }
    var turns by remember(chats) { mutableIntStateOf(0) }
    LaunchedEffect(chats) {
        var count = 0
        chats.forEach { count += it.turns.size }
        turns = count
    }
    Page("Activity") {
        Text(
            "$turns turns in ${chats.size} saved chats. Everything stays on this device.",
            color = LocalPal.current.sub,
            fontSize = 14.sp,
        )
        ToggleRow(
            Icons.Outlined.History,
            "Save chat history",
            "Keep chats on this device for search and resume",
            saveHistory,
            onSaveHistory,
        )
        Head("Recent chats")
        if (chats.isEmpty()) {
            Text(
                "No saved chats yet.",
                color = LocalPal.current.sub,
                fontSize = 14.sp,
                modifier = Modifier.padding(12.dp),
            )
        }
        chats.forEach { chat ->
            Item(
                Icons.Outlined.ChatBubbleOutline,
                chat.title.ifBlank { "Untitled chat" },
                "${date(chat.updatedAt)} · ${preview(chat)}",
                { onOpen(chat) },
            ) {
                IconButton({ onDelete(chat) }) {
                    Icon(Icons.Outlined.DeleteOutline, "Delete chat", tint = LocalPal.current.sub)
                }
            }
        }
        if (chats.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            OutlinedButton({ confirmClear = true }, Modifier.fillMaxWidth()) {
                Icon(Icons.Outlined.DeleteSweep, null)
                Spacer(Modifier.width(8.dp))
                Text("Clear all chat history")
            }
        }
    }
    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Clear chat history?") },
            text = { Text("This deletes every saved chat on this device. It cannot be undone.") },
            confirmButton = {
                TextButton({ onClear(); confirmClear = false }) { Text("Clear") }
            },
            dismissButton = {
                TextButton({ confirmClear = false }) { Text("Cancel") }
            },
        )
    }
}

private fun approvalLabel(id: String): String = when (id) {
    "auto_edit" -> "Auto-edit"
    "yolo" -> "YOLO"
    "plan" -> "Plan"
    else -> "Ask for approval"
}

@Composable
fun SettingsScreen(go: (String) -> Unit, state: RuntimeState, actions: UiActions) {
    val context = LocalContext.current
    var help by remember { mutableStateOf(SettingsStore.helpImprove(context)) }
    val key = SettingsStore.apiKey(context)
    val model = SettingsStore.model(context)
    val approval = SettingsStore.approvalMode(context)
    Page("Settings") {
        Item(Icons.Outlined.Terminal, "Gemini CLI", if (state.ready) "On-device backend ready" else "Starting…", { go("backend") }) {
            Text(if (state.ready) "Online" else "…", color = LocalPal.current.accent)
        }
        Head("General")
        Nav(Icons.Outlined.Palette, "Appearance", "Theme and animations") { go("appearance") }
        Nav(Icons.Outlined.Language, "Language", languageName(SettingsStore.language(context))) { go("language") }
        Nav(Icons.Outlined.Memory, "Model", modelName(model)) { go("model") }
        Nav(Icons.Outlined.Folder, "Workspace files", "Files Gemini can read and edit") { go("workspace") }
        Nav(Icons.Outlined.Terminal, "Shell & tools", "TMPDIR, PATH and diagnostics") { go("shell") }
        Nav(Icons.Outlined.Terminal, "Terminal", "Advanced command runner") { go("terminal") }
        Nav(Icons.Outlined.SmartToy, "Rustbucket", "Two local brains, no Gemini") { go("rustbucket") }
        Nav(Icons.Outlined.Lock, "Privacy & safety") { go("privacy") }
        Head("CLI")
        Nav(Icons.Outlined.Terminal, "Backend", if (state.ready) "127.0.0.1:${state.port}" else "starting…") { go("backend") }
        Nav(Icons.Outlined.Key, "API key", if (key.isBlank()) "Not set" else "••••${key.takeLast(4)}") { go("apiKey") }
        Nav(
            Icons.Outlined.AccountCircle,
            "Google account",
            if (ProfileStore.signedIn) ProfileStore.email.ifBlank { "Signed in" } else "Not signed in",
        ) { go("account") }
        Nav(Icons.Outlined.Code, "GitHub", if (GithubStore.connected) GithubStore.login else "Not connected") {
            go("github")
        }
        Nav(Icons.Outlined.Shield, "Tool approval", approvalLabel(approval)) { go("approval") }
        Head("About")
        ToggleRow(
            Icons.Outlined.VolunteerActivism,
            "Help improve Gemini",
            "Share anonymous crash reports and feature usage",
            help,
        ) {
            help = it
            SettingsStore.setHelpImprove(context, it)
        }
        Nav(Icons.Outlined.Info, "About & licences") { go("about") }
        Nav(Icons.Outlined.RestartAlt, "Restart app") { actions.restartApp() }
        Nav(Icons.Outlined.PowerSettingsNew, "Exit") { actions.exitApp() }
    }
}

@Composable
fun ApiKeyScreen(back: () -> Unit) {
    val context = LocalContext.current
    var value by remember { mutableStateOf(SettingsStore.apiKey(context)) }
    var visible by remember { mutableStateOf(false) }
    Page("API key", back) {
        Text("Stored on this device only. Create a key at aistudio.google.com/apikey.", color = LocalPal.current.sub, fontSize = 14.sp)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = value,
            onValueChange = { value = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Gemini API key") },
            singleLine = true,
            visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        )
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = CenterVertically) {
            TextButton({ visible = !visible }) { Text(if (visible) "Hide" else "Show") }
            Spacer(Modifier.weight(1f))
            Button({ SettingsStore.setApiKey(context, value.trim()); back() }) { Text("Save") }
        }
    }
}

@Composable
fun ShellToolsScreen(back: () -> Unit) {
    val context = LocalContext.current
    val p = LocalPal.current
    val tmp = ToolEnvironment.tmpDir(context)
    val bin = ToolEnvironment.binDir(context)
    val tools = remember { ToolEnvironment.status(context) }
    Page("Shell & tools", back) {
        Text(
            "Shell commands run through /system/bin/sh with the app's private TMPDIR and bundled BusyBox/make on PATH.",
            color = p.sub,
            fontSize = 14.sp,
        )
        Head("Runtime paths")
        Item(Icons.Outlined.Folder, "TMPDIR", tmp.absolutePath)
        Item(Icons.Outlined.Terminal, "Tool bin", bin.absolutePath)
        Head("Available")
        tools.filter { it.available }.forEach { tool ->
            Item(Icons.Outlined.CheckCircle, tool.name, tool.path)
        }
        Head("Not bundled")
        tools.filterNot { it.available }.forEach { tool ->
            Item(
                Icons.Outlined.ErrorOutline,
                tool.name,
                "Add a package or use the matching Android/CI tool",
            )
        }
        Head("Diagnostic commands")
        Text(
            "geminix doctor\ngeminix logs 500\ngeminix crash\ngeminix apk app.apk\ngeminix net\ngeminix props\ngeminix node -e \"console.log(process.version)\"",
            color = p.text,
            fontSize = 13.sp,
            fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
            modifier = Modifier.padding(12.dp),
        )
    }
}

@Composable
fun AccountScreen(back: () -> Unit, actions: UiActions) {
    val context = LocalContext.current
    val p = LocalPal.current
    var developer by remember { mutableStateOf(SettingsStore.developerMode(context)) }
    var confirmDeveloper by remember { mutableStateOf(false) }
    var clientId by remember {
        mutableStateOf(
            if (developer) SettingsStore.googleClientIdOverride(context) else "",
        )
    }
    var redirect by remember {
        mutableStateOf(
            if (developer) SettingsStore.googleRedirectUriOverride(context) else "",
        )
    }
    Page("Google account", back) {
        if (ProfileStore.signedIn) {
            Text(ProfileStore.name.ifBlank { "Signed in" }, color = p.text, fontSize = 20.sp)
            Text(ProfileStore.email, color = p.sub, fontSize = 14.sp)
            Button(
                {
                    actions.signOut()
                },
                Modifier.padding(top = 12.dp),
            ) { Text("Sign out") }
            val backup = RuntimeState.backupMessage.orEmpty()
            if (backup.isNotBlank()) {
                Text(
                    backup,
                    color = p.accent,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
            Spacer(Modifier.height(20.dp))
        } else {
            Text(
                "Sign in with Google to sync your chats and profile. Chat history is backed up to this account's private Google Drive app-data folder.",
                color = p.sub,
                fontSize = 14.sp,
            )
            Spacer(Modifier.height(12.dp))
        }
        Head("Google sign-in")
        Text(
            "The built-in OAuth client is used automatically. Its client ID is hidden and cannot be changed unless developer mode is enabled.",
            color = p.sub,
            fontSize = 13.sp,
            modifier = Modifier.padding(horizontal = 12.dp),
        )
        Button(
            {
                if (developer) {
                    SettingsStore.setGoogleClientId(context, clientId)
                    SettingsStore.setGoogleRedirectUri(context, redirect)
                }
                actions.startGoogleSignIn()
            },
            Modifier.fillMaxWidth().padding(top = 12.dp),
            enabled = SettingsStore.googleClientId(context).isNotBlank(),
        ) {
            GoogleIcon(20.dp)
            Spacer(Modifier.width(10.dp))
            Text("Sign in with Google")
        }
        Head("Developer")
        ToggleRow(
            Icons.Outlined.BugReport,
            "Developer mode",
            "Required to override OAuth client settings",
            developer,
        ) {
            if (!developer && it) confirmDeveloper = true
            else {
                developer = it
                SettingsStore.setDeveloperMode(context, it)
                if (!it) {
                    clientId = ""
                    redirect = ""
                }
            }
        }
        if (developer) {
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = clientId,
                onValueChange = { clientId = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Custom Client ID") },
                placeholder = { Text("Leave blank for the hidden built-in client") },
                singleLine = true,
            )
            OutlinedTextField(
                value = redirect,
                onValueChange = { redirect = it },
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                label = { Text("Custom Redirect URI") },
                placeholder = { Text(SettingsStore.DEFAULT_GOOGLE_REDIRECT_URI) },
                singleLine = true,
            )
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = CenterVertically) {
                TextButton({
                    SettingsStore.setGoogleClientId(context, clientId)
                    SettingsStore.setGoogleRedirectUri(context, redirect)
                }) { Text("Save custom values") }
                Spacer(Modifier.weight(1f))
                TextButton({
                    clientId = ""
                    redirect = ""
                    SettingsStore.setGoogleClientId(context, "")
                    SettingsStore.setGoogleRedirectUri(context, "")
                }) { Text("Reset to built-in") }
            }
        }
    }
    if (confirmDeveloper) {
        AlertDialog(
            onDismissRequest = { confirmDeveloper = false },
            title = { Text("Enable developer mode?") },
            text = {
                Text(
                    "Developer mode lets you replace the built-in Google OAuth client. Only use a client ID you own. A wrong client can break sign-in and chat backup.",
                )
            },
            confirmButton = {
                TextButton({
                    developer = true
                    SettingsStore.setDeveloperMode(context, true)
                    confirmDeveloper = false
                }) { Text("Enable") }
            },
            dismissButton = {
                TextButton({ confirmDeveloper = false }) { Text("Cancel") }
            },
        )
    }
}

@Composable
fun ApprovalScreen(back: () -> Unit) {
    val context = LocalContext.current
    var current by remember { mutableStateOf(SettingsStore.approvalMode(context)) }
    val options = listOf(
        "default" to "Ask for approval",
        "auto_edit" to "Auto-edit (file edits)",
        "yolo" to "YOLO (all tools)",
        "plan" to "Plan (read-only)",
    )
    Page("Tool approval", back) {
        Text(
            "Headless turns cannot show approval prompts. Choose how much the CLI may do on its own in Chat mode. Task mode always uses YOLO so it can complete tasks.",
            color = LocalPal.current.sub,
            fontSize = 13.sp,
        )
        options.forEach { (id, label) ->
            Opt(label, null, current == id) {
                SettingsStore.setApprovalMode(context, id)
                current = id
                back()
            }
        }
    }
}

@Composable
fun ModelSettingsScreen(back: () -> Unit) {
    val context = LocalContext.current
    var value by remember { mutableStateOf(SettingsStore.model(context)) }
    var custom by remember { mutableStateOf(if (Models.any { it.id == value }) "" else value) }
    Page("Model", back) {
        Text(
            "Choose a model the Gemini CLI supports. Auto lets the CLI pick.",
            color = LocalPal.current.sub,
            fontSize = 13.sp,
        )
        Models.forEach { model ->
            Opt(model.name, "${model.description} · ${model.id}", value == model.id) {
                value = model.id
                SettingsStore.setModel(context, model.id)
                back()
            }
        }
        Head("Custom model ID")
        OutlinedTextField(
            value = custom,
            onValueChange = { custom = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Model ID") },
            singleLine = true,
        )
        Button(
            {
                val id = custom.trim().ifBlank { SettingsStore.DEFAULT_MODEL }
                SettingsStore.setModel(context, id)
                back()
            },
            Modifier.padding(top = 12.dp),
        ) { Text("Use custom model") }
    }
}

@Composable
fun AppearanceScreen(
    mode: Int,
    setMode: (Int) -> Unit,
    appearance: UiAppearance,
    setAppearance: (UiAppearance) -> Unit,
    anim: Boolean,
    setAnim: (Boolean) -> Unit,
    back: () -> Unit,
) = Page("Appearance", back) {
    val p = LocalPal.current
    Head("Theme")
    listOf("Dark", "Light", "System default").forEachIndexed { i, s ->
        Opt(s, null, mode == i) { setMode(i) }
    }

    Head("Accent")
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        listOf(
            "blue" to "Blue", "violet" to "Violet", "emerald" to "Emerald",
            "amber" to "Amber", "rose" to "Rose", "cyan" to "Cyan",
        ).forEach { (id, label) ->
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(
                    Modifier.size(42.dp).clip(RoundedCornerShape(14.dp))
                        .background(accentColor(id, p.dark))
                        .border(
                            if (appearance.accent == id) 3.dp else 1.dp,
                            if (appearance.accent == id) p.text else p.chip,
                            RoundedCornerShape(14.dp),
                        )
                        .clickable { setAppearance(appearance.copy(accent = id)) },
                )
                Text(label, color = if (appearance.accent == id) p.text else p.sub, fontSize = 11.sp)
            }
        }
    }

    Head("Surface")
    ToggleRow(
        Icons.Outlined.DarkMode,
        "True black",
        "Use pure black backgrounds in dark mode",
        appearance.amoled,
    ) { setAppearance(appearance.copy(amoled = it)) }

    Head("Density")
    listOf("compact" to "Compact", "comfortable" to "Comfortable", "spacious" to "Spacious")
        .forEach { (id, label) ->
            Opt(label, null, appearance.density == id) {
                setAppearance(appearance.copy(density = id))
            }
        }

    Head("Message bubbles")
    listOf("rounded" to "Rounded", "minimal" to "Minimal", "square" to "Square")
        .forEach { (id, label) ->
            Opt(label, null, appearance.bubble == id) {
                setAppearance(appearance.copy(bubble = id))
            }
        }

    Head("Text size")
    listOf(0.9f to "Small", 1.0f to "Default", 1.15f to "Large", 1.3f to "Extra large")
        .forEach { (scale, label) ->
            Opt(label, null, kotlin.math.abs(appearance.fontScale - scale) < 0.01f) {
                setAppearance(appearance.copy(fontScale = scale))
            }
        }

    Head("Motion")
    ToggleRow(Icons.Outlined.Animation, "Response animations", "Orbiting dots and shimmer status", anim, setAnim)

    Head("Preview")
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp)
            .clip(RoundedCornerShape(p.corner)).background(p.input).padding(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            GeminiStar(22.dp)
            Spacer(Modifier.width(10.dp))
            Text("Gemini", color = p.text, fontSize = 15.sp)
            Spacer(Modifier.weight(1f))
            Text("now", color = p.sub, fontSize = 11.sp)
        }
        Text(
            "Your accent, bubble shape, density and text size update live.",
            color = p.text,
            fontSize = 15.sp,
            modifier = Modifier.padding(top = 10.dp).clip(RoundedCornerShape(p.corner))
                .background(p.bubble).padding(12.dp),
        )
    }
}

@Composable
fun BackendScreen(back: () -> Unit, state: RuntimeState) = Page("Backend", back) {
    val p = LocalPal.current
    Text("The Gemini CLI runs inside this app through nodejs-mobile.", color = p.sub, fontSize = 14.sp)
    Head("Status")
    Item(Icons.Outlined.Terminal, if (state.ready) "Running" else "Starting", if (state.ready) "127.0.0.1:${state.port}" else null)
    Item(Icons.Outlined.Lock, "Loopback only", "Every /chat request requires the per-launch token")
    Item(Icons.Outlined.Memory, "Runtime", "Node.js 18 · headless stream-json")
    Head("Endpoints")
    Text(
        "/health · /chat · /config · /tool/node · /tool/shell",
        color = p.sub,
        fontSize = 13.sp,
        modifier = Modifier.padding(12.dp),
    )
}

private fun workspaceRoot(context: android.content.Context): File =
    SettingsStore.activeWorkspace(context).takeIf { it.isNotBlank() }?.let(::File)
        ?: File(context.filesDir, "workspace")

private fun workspaceFiles(root: File): List<File> =
    root.walkTopDown()
        .filter { it.isFile }
        .sortedBy { it.relativeTo(root).path.lowercase() }
        .toList()

private fun formatSize(bytes: Long): String = when {
    bytes >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}

@Composable
fun WorkspaceScreen(back: () -> Unit, actions: UiActions) {
    val context = LocalContext.current
    val p = LocalPal.current
    var chats by remember { mutableStateOf(ChatStore.load(context)) }
    val activeId = RuntimeState.activeChatId
    var selectedId by remember { mutableStateOf(activeId ?: chats.firstOrNull()?.id) }
    var menuOpen by remember { mutableStateOf(false) }
    val imported = RuntimeState.importedFile

    LaunchedEffect(RuntimeState.historyRevision, imported, activeId) {
        val loaded = ChatStore.load(context)
        chats = loaded
        val keep = selectedId
        if (keep == null || (keep != activeId && loaded.none { it.id == keep })) {
            selectedId = activeId ?: loaded.firstOrNull()?.id
        }
    }

    val selected = chats.firstOrNull { it.id == selectedId }
    val selectedRoot = remember(selected?.id, selected?.workspace, activeId) {
        selected?.workspace?.takeIf { it.isNotBlank() }?.let(::File)?.takeIf { it.isDirectory }
            ?: selected?.let { runCatching { ChatWorkspace.root(context, it.id) }.getOrNull() }
            ?: workspaceRoot(context)
    }
    var files by remember(selectedRoot.path) { mutableStateOf(workspaceFiles(selectedRoot)) }
    LaunchedEffect(selectedRoot.path, imported, RuntimeState.historyRevision) {
        files = workspaceFiles(selectedRoot)
    }

    Page("Workspace files", back) {
        Text(
            "Each chat has its own isolated workspace. Pick a chat below to inspect its files; imported files and repository copies stay with that chat.",
            color = p.sub,
            fontSize = 13.sp,
        )
        Spacer(Modifier.height(10.dp))
        Box {
            OutlinedButton(
                { menuOpen = true },
                Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        selected?.title?.takeIf { it.isNotBlank() } ?: "Current chat",
                        color = p.text,
                        fontSize = 14.sp,
                        maxLines = 1,
                    )
                    Text(
                        selectedRoot.absolutePath,
                        color = p.sub,
                        fontSize = 10.sp,
                        maxLines = 1,
                    )
                }
                Icon(Icons.Outlined.ExpandMore, "Choose chat workspace", tint = p.sub)
            }
            DropdownMenu(
                menuOpen,
                { menuOpen = false },
                containerColor = p.input,
                shape = RoundedCornerShape(16.dp),
            ) {
                if (activeId != null && chats.none { it.id == activeId }) {
                    DropdownMenuItem(
                        { Text("Current chat · ${workspaceRoot(context).name}") },
                        { selectedId = activeId; menuOpen = false },
                        leadingIcon = { Icon(Icons.Outlined.ChatBubbleOutline, null) },
                    )
                }
                if (chats.isEmpty()) {
                    DropdownMenuItem(
                        { Text("No saved chats yet") },
                        {},
                        enabled = false,
                    )
                }
                chats.forEach { chat ->
                    val path = chat.workspace?.takeIf { it.isNotBlank() }
                        ?: runCatching { ChatWorkspace.root(context, chat.id).absolutePath }.getOrDefault("")
                    DropdownMenuItem(
                        {
                            Column {
                                Text(
                                    chat.title.ifBlank { "Untitled chat" },
                                    color = p.text,
                                    fontSize = 14.sp,
                                    maxLines = 1,
                                )
                                Text(
                                    path.ifBlank { "Workspace not created yet" },
                                    color = p.sub,
                                    fontSize = 10.sp,
                                    maxLines = 1,
                                )
                            }
                        },
                        { selectedId = chat.id; menuOpen = false },
                        leadingIcon = { Icon(Icons.Outlined.ChatBubbleOutline, null) },
                    )
                }
            }
        }
        Text(
            selectedRoot.absolutePath,
            color = p.accent,
            fontSize = 11.sp,
            modifier = Modifier.padding(top = 8.dp),
        )
        Spacer(Modifier.height(8.dp))
        if (selected == null || selected.id == activeId) {
            Button({ actions.importFile() }) {
                Icon(Icons.Outlined.UploadFile, null)
                Spacer(Modifier.width(8.dp))
                Text("Import file")
            }
        } else {
            Text(
                "This is another chat's workspace. Open that chat to import files; you can still preview or delete files here.",
                color = p.sub,
                fontSize = 12.sp,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }
        Head("${files.size} files")
        if (files.isEmpty()) {
            Text(
                "No files yet. Use the + button in the composer or Import file.",
                color = p.sub,
                fontSize = 14.sp,
                modifier = Modifier.padding(12.dp),
            )
        }
        files.forEach { file ->
            Item(
                Icons.Outlined.Description,
                file.relativeTo(selectedRoot).path,
                formatSize(file.length()),
                onClick = { actions.previewFile(file.absolutePath) },
            ) {
                IconButton({
                    file.delete()
                    files = workspaceFiles(selectedRoot)
                }) { Icon(Icons.Outlined.DeleteOutline, "Delete file", tint = p.sub) }
            }
        }
    }
}

private fun languageName(tag: String): String = when (tag) {
    "es" -> "Español"
    "fr" -> "Français"
    "de" -> "Deutsch"
    "ja" -> "日本語"
    "zh" -> "中文"
    else -> "English"
}

@Composable
fun LanguageScreen(back: () -> Unit) {
    val context = LocalContext.current
    var current by remember { mutableStateOf(SettingsStore.language(context)) }
    Page("Language", back) {
        Text(
            "Choose the language for setup and interface labels. English is the complete source language.",
            color = LocalPal.current.sub,
            fontSize = 13.sp,
        )
        listOf(
            "en" to "English", "es" to "Español", "fr" to "Français",
            "de" to "Deutsch", "ja" to "日本語", "zh" to "中文",
        ).forEach { (id, label) ->
            Nav(
                if (current == id) Icons.Outlined.CheckCircle else Icons.Outlined.Circle,
                label,
                if (current == id) "Selected" else null,
            ) {
                current = id
                SettingsStore.setLanguage(context, id)
            }
        }
    }
}

@Composable
fun RustbucketSettingsScreen(back: () -> Unit, go: (String) -> Unit) {
    val context = LocalContext.current
    var subagents by remember { mutableStateOf(SettingsStore.rustbucketSubagents(context)) }
    var useModel by remember { mutableStateOf(SettingsStore.rustbucketUseModel(context)) }
    var localModelUrl by remember { mutableStateOf(SettingsStore.rustbucketLocalModelUrl(context)) }
    var skillUrl by remember { mutableStateOf("") }
    var skillStatus by remember { mutableStateOf("") }
    var importingSkill by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Page("Rustbucket", back) {
        val p = LocalPal.current
        Text(
            "Rustbucket is a coding agent. With Gemini chat enabled it uses your API key for natural conversation, planning, and tool use, then verifies edits with local tools. Without a key, or with Gemini chat off, it falls back to the on-device reasoning core.",
            color = p.sub,
            fontSize = 13.sp,
        )
        Head("Brain")
        ToggleRow(
            Icons.Outlined.SmartToy,
            "Gemini chat",
            "Use your API key for real conversation and tool use; local fallback",
            useModel,
        ) {
            useModel = it
            SettingsStore.setRustbucketUseModel(context, it)
        }
        ToggleRow(
            Icons.Outlined.Hub,
            "Sub-agents",
            "Use 10 Rust + 10 C++ parallel reviewers for deep checks",
            subagents,
        ) {
            subagents = it
            SettingsStore.setRustbucketSubagents(context, it)
        }
        Text(
            "Optional local neural brain: point this at an OpenAI-compatible server such as llama.cpp or Ollama on 127.0.0.1. When set, it replaces Gemini for Rustbucket chat. Leave blank to use Gemini when available, or the on-device core.",
            color = p.sub,
            fontSize = 13.sp,
        )
        OutlinedTextField(
            value = localModelUrl,
            onValueChange = {
                localModelUrl = it
                SettingsStore.setRustbucketLocalModelUrl(context, it)
            },
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            label = { Text("Local model endpoint (optional)") },
            placeholder = { Text("http://127.0.0.1:8080") },
            singleLine = true,
        )
        Head("Skills")
        Text(
            "Import an Agent Skill from a raw GitHub URL. Rustbucket stores it in .agents/skills and uses it as local instructions.",
            color = p.sub,
            fontSize = 13.sp,
        )
        OutlinedTextField(
            value = skillUrl,
            onValueChange = { skillUrl = it },
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            label = { Text("Skill URL") },
            placeholder = { Text("https://raw.githubusercontent.com/.../SKILL.md") },
            singleLine = true,
        )
        Row(verticalAlignment = CenterVertically) {
            Button(
                onClick = {
                    if (skillUrl.isBlank()) {
                        skillStatus = "Paste a raw GitHub SKILL.md URL first."
                    } else {
                        importingSkill = true
                        skillStatus = "Importing..."
                        scope.launch {
                            skillStatus = runCatching {
                                val result = ChatClient(context).importSkill(skillUrl)
                                "Imported ${result.optString("name")} to ${result.optString("path")}"
                            }.getOrElse { error ->
                                error.message ?: "Import failed."
                            }
                            importingSkill = false
                        }
                    }
                },
                enabled = !importingSkill,
            ) {
                if (importingSkill) {
                    CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                }
                Text(if (importingSkill) "Importing" else "Import skill")
            }
            if (skillStatus.isNotBlank()) {
                Spacer(Modifier.width(12.dp))
                Text(skillStatus, color = p.sub, fontSize = 12.sp)
            }
        }
        Head("Tools")
        Nav(Icons.Outlined.Terminal, "Terminal", "Run commands in the workspace") { go("terminal") }
        Nav(Icons.Outlined.Storage, "Backend", "Loopback runtime status") { go("backend") }
    }
}

@Composable
fun PrivacyScreen(back: () -> Unit, actions: UiActions, onClearAll: () -> Unit) {
    val context = LocalContext.current
    var chats by remember { mutableStateOf(ChatStore.load(context)) }
    var confirmClear by remember { mutableStateOf(false) }
    Page("Privacy & safety", back) {
        Text(
            "Chats are stored in this app's private storage. They are never uploaded by the UI.",
            color = LocalPal.current.sub,
            fontSize = 13.sp,
        )
        Head("Your data")
        Nav(Icons.Outlined.Download, "Export chats", "${chats.size} saved chats as JSON") {
            actions.shareText(ChatStore.export(context))
        }
        Nav(Icons.Outlined.Delete, "Clear chat history", "${chats.size} saved chats") { confirmClear = true }
    }
    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Clear chat history?") },
            text = { Text("This deletes every saved chat on this device.") },
            confirmButton = {
                TextButton({
                    onClearAll()
                    chats = emptyList()
                    confirmClear = false
                }) { Text("Clear") }
            },
            dismissButton = { TextButton({ confirmClear = false }) { Text("Cancel") } },
        )
    }
}

@Composable
fun AboutScreen(back: () -> Unit, actions: UiActions) = Page("About", back) {
    Row(Modifier.padding(12.dp), verticalAlignment = CenterVertically) {
        GeminiStar(40.dp)
        Spacer(Modifier.width(16.dp))
        Column {
            Text("Gemini CLI Android", fontSize = 20.sp, color = LocalPal.current.text)
            Text("Version ${BuildConfig.VERSION_NAME} · Material 3", color = LocalPal.current.sub)
        }
    }
    Head("Project")
    Nav(Icons.Outlined.Code, "Source code") { actions.openUrl("https://github.com/Lynxifyy/gemini-cli-android") }
    Nav(Icons.Outlined.Terminal, "Gemini CLI") { actions.openUrl("https://github.com/google-gemini/gemini-cli") }
    Nav(Icons.Outlined.Description, "Licences") { actions.openUrl("https://github.com/google-gemini/gemini-cli/blob/main/LICENSE") }
}
