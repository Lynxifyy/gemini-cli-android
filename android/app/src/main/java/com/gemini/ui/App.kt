package com.gemini.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Alignment.Companion.CenterVertically
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.*
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.UiActions
import kotlinx.coroutines.launch

data class Dest(val route: String, val label: String, val icon: ImageVector)

@Composable
fun Avatar() = Box(
    Modifier.size(32.dp).clip(CircleShape)
        .background(Brush.linearGradient(listOf(GBlue, GPurple, GRed))),
    Alignment.Center,
) { Text("D", color = Color.White) }

@Composable
fun UpgradePill() {
    val p = LocalPal.current
    Row(
        Modifier.clip(RoundedCornerShape(24.dp)).background(p.upgrade)
            .clickable { }.padding(18.dp, 12.dp),
        verticalAlignment = CenterVertically,
    ) {
        GeminiStar(18.dp); Spacer(Modifier.width(8.dp))
        Text("Upgrade", color = p.onUpgrade, fontSize = 16.sp)
    }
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
    onClear: () -> Unit,
    onSettings: () -> Unit,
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
                { Text("Copy last response") },
                { actions.copyText(turns.lastOrNull()?.text.orEmpty()); open = false },
                leadingIcon = { Icon(Icons.Outlined.ContentCopy, null) },
            )
            DropdownMenuItem(
                { Text("Import file") },
                { actions.importFile(); open = false },
                leadingIcon = { Icon(Icons.Outlined.UploadFile, null) },
            )
            DropdownMenuItem(
                { Text("Clear chat") },
                { onClear(); open = false },
                leadingIcon = { Icon(Icons.Outlined.DeleteSweep, null) },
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

    var mode by remember { mutableIntStateOf(SettingsStore.themeMode(context)) }
    var anim by remember { mutableStateOf(SettingsStore.motion(context)) }
    SideEffect { MotionOn = anim }
    val dark = when (mode) {
        0 -> true
        1 -> false
        else -> isSystemInDarkTheme()
    }

    GeminiTheme(dark) {
        val p = LocalPal.current
        var route by remember { mutableStateOf("chat") }
        val turns = remember { mutableStateListOf<Turn>() }
        var sel by remember { mutableIntStateOf(0) }
        val scope = rememberCoroutineScope()
        val chat = remember { ChatController(context, scope) }
        val dests = listOf(
            Dest("chat", "New chat", Icons.Outlined.Edit),
            Dest("search", "Search", Icons.Outlined.Search),
            Dest("gems", "Gems", Icons.Outlined.Apps),
            Dest("create", "Create", Icons.Outlined.Brush),
            Dest("activity", "Activity", Icons.Outlined.History),
            Dest("learning", "Learning", Icons.Outlined.School),
        )
        fun nav(d: String) {
            if (d == "chat") {
                turns.clear()
                chat.reset()
            }
            route = d
        }
        val backToSettings: () -> Unit = { route = "settings" }
        val settingsRoutes = remember {
            setOf("appearance", "model", "apiKey", "approval", "privacy", "extensions", "about")
        }
        BackHandler(enabled = route != "chat") {
            route = if (route in settingsRoutes) "settings" else "chat"
        }
        val content: @Composable () -> Unit = {
            when (route) {
                "chat" -> ChatScreen(turns, sel, { sel = it }) { chat.send(it, turns) }
                "search" -> SearchScreen { route = "chat" }
                "gems" -> GemsScreen()
                "create" -> CreateScreen()
                "activity" -> ActivityScreen()
                "learning" -> LearningScreen()
                "settings" -> SettingsScreen({ route = it }, state, actions)
                "appearance" -> AppearanceScreen(
                    mode,
                    { mode = it; SettingsStore.setThemeMode(context, it) },
                    anim,
                    { anim = it; SettingsStore.setMotion(context, it); MotionOn = it },
                    backToSettings,
                )
                "model" -> ModelSettingsScreen(backToSettings)
                "apiKey" -> ApiKeyScreen(backToSettings)
                "approval" -> ApprovalScreen(backToSettings)
                "privacy" -> PrivacyScreen(backToSettings)
                "extensions" -> ExtensionsScreen(backToSettings)
                else -> AboutScreen(backToSettings)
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
                        GeminiStar(30.dp); Spacer(Modifier.height(12.dp))
                        dests.forEach { RailBtn(it.icon, route == it.route) { nav(it.route) } }
                        Spacer(Modifier.weight(1f))
                        RailBtn(
                            Icons.Outlined.Settings,
                            route in settingsRoutes,
                        ) { route = "settings" }
                        Avatar()
                    }
                    Column(Modifier.weight(1f)) {
                        Row(
                            Modifier.fillMaxWidth().padding(16.dp),
                            Arrangement.End,
                            CenterVertically,
                        ) {
                            UpgradePill(); Spacer(Modifier.width(12.dp))
                            Icon(Icons.Outlined.ChatBubbleOutline, null, tint = p.text)
                            AppMenu(
                                turns,
                                { turns.clear(); chat.reset() },
                                { route = "settings" },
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
                                GeminiStar(28.dp); Spacer(Modifier.width(12.dp))
                                Text("Gemini", fontSize = 22.sp, color = p.text)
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
                            Text("Gemini", fontSize = 20.sp, color = p.text)
                            Spacer(Modifier.weight(1f))
                            UpgradePill(); Spacer(Modifier.width(8.dp))
                            Avatar()
                            AppMenu(
                                turns,
                                { turns.clear(); chat.reset() },
                                { route = "settings" },
                                actions,
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Box(Modifier.weight(1f)) { content() }
                    }
                }
            }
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
