package com.gemini.ui
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment.Companion.CenterVertically
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.*
import dev.geminicli.android.BuildConfig
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.UiActions

@Composable fun Page(title: String, back: (() -> Unit)? = null, c: @Composable ColumnScope.() -> Unit) { val p = LocalPal.current
 Box(Modifier.fillMaxSize(), Alignment.TopCenter) { Column(Modifier.widthIn(max = 760.dp).fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp, 16.dp)) {
  Row(verticalAlignment = CenterVertically) { back?.let { IconButton(it) { Icon(Icons.Outlined.ArrowBack, null, tint = p.text) } }; Text(title, fontSize = 30.sp, color = p.text) }
  Spacer(Modifier.height(16.dp)); c() } } }
@Composable fun Head(t: String) = Text(t, Modifier.padding(12.dp, 20.dp, 0.dp, 6.dp), color = LocalPal.current.sub, fontSize = 14.sp)
@Composable fun Item(icon: ImageVector, title: String, sub: String? = null, onClick: () -> Unit = {}, end: @Composable () -> Unit = {}) { val p = LocalPal.current
 Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClick = onClick).padding(12.dp, 14.dp), verticalAlignment = CenterVertically) {
  Icon(icon, null, tint = p.sub); Spacer(Modifier.width(16.dp)); Column(Modifier.weight(1f)) { Text(title, color = p.text, fontSize = 16.sp); sub?.let { Text(it, color = p.sub, fontSize = 14.sp) } }; end() } }
@Composable fun Nav(icon: ImageVector, title: String, sub: String? = null, go: () -> Unit) = Item(icon, title, sub, go) { Icon(Icons.Outlined.ChevronRight, null, tint = LocalPal.current.sub) }
@Composable fun Tog(icon: ImageVector, title: String, sub: String? = null, init: Boolean = false) { var on by remember { mutableStateOf(init) }
 Item(icon, title, sub, { on = !on }) { Switch(on, { on = it }) } }
@Composable fun Opt(title: String, sub: String?, sel: Boolean, locked: Boolean = false, click: () -> Unit) { val p = LocalPal.current
 Item(if (locked) Icons.Outlined.Lock else Icons.Outlined.Circle, title, sub, click) { if (sel) Icon(Icons.Outlined.Check, null, tint = p.accent) } }
@Composable fun Tile(icon: ImageVector, title: String, desc: String, mod: Modifier) { val p = LocalPal.current
 Column(mod.clip(RoundedCornerShape(20.dp)).background(p.input).clickable { }.padding(18.dp)) { Icon(icon, null, tint = p.accent); Spacer(Modifier.height(24.dp)); Text(title, color = p.text, fontSize = 16.sp); Text(desc, color = p.sub, fontSize = 13.sp) } }
@Composable fun Grid(items: List<Triple<ImageVector, String, String>>) = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
 items.chunked(2).forEach { r -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { r.forEach { Tile(it.first, it.second, it.third, Modifier.weight(1f)) }; if (r.size == 1) Spacer(Modifier.weight(1f)) } } }

@Composable fun SearchScreen(open: () -> Unit) = Page("Search") { val p = LocalPal.current
 Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(p.input).padding(16.dp), verticalAlignment = CenterVertically) { Icon(Icons.Outlined.Search, null, tint = p.sub); Spacer(Modifier.width(12.dp)); Text("Search chats", color = p.sub, fontSize = 17.sp) }
 Head("Recent"); listOf("Fix Gradle build error", "Termux + Gemini CLI setup", "Material 3 theme ideas", "Regex for log parsing", "Explain coroutines").forEach { Item(Icons.Outlined.ChatBubbleOutline, it, onClick = open) } }
@Composable fun GemsScreen() = Page("Gems") { Head("Made by Google"); Grid(listOf(Triple(Icons.Outlined.AutoStories, "Storybook", "Illustrated stories"), Triple(Icons.Outlined.Lightbulb, "Brainstormer", "Ideas on demand"), Triple(Icons.Outlined.Work, "Career guide", "Plan your next move"), Triple(Icons.Outlined.Code, "Coding partner", "Build and debug"), Triple(Icons.Outlined.School, "Learning coach", "Study smarter"), Triple(Icons.Outlined.Edit, "Writing editor", "Polish your drafts")))
 Spacer(Modifier.height(16.dp)); FilledTonalButton({}) { Icon(Icons.Outlined.Add, null); Spacer(Modifier.width(8.dp)); Text("New Gem") } }
@Composable fun CreateScreen() = Page("Create") { Grid(listOf(Triple(Icons.Outlined.Image, "Create image", "From a prompt"), Triple(Icons.Outlined.Videocam, "Create video", "Short clips"), Triple(Icons.Outlined.Dashboard, "Canvas", "Docs and code, live"), Triple(Icons.Outlined.TravelExplore, "Deep Research", "Multi-step reports"))) }
@Composable fun ActivityScreen() = Page("Activity") { Tog(Icons.Outlined.History, "Save activity", "Chats are saved to your account", true); Tog(Icons.Outlined.Mic, "Include audio recordings"); Head("Auto-delete"); Nav(Icons.Outlined.Timer, "Keep for", "18 months") {}; Nav(Icons.Outlined.DeleteSweep, "Delete activity") {} }
@Composable fun LearningScreen() = Page("Guided learning") { Grid(listOf(Triple(Icons.Outlined.Functions, "Math", "Step by step"), Triple(Icons.Outlined.Science, "Science", "Explore concepts"), Triple(Icons.Outlined.Translate, "Languages", "Practice speaking"), Triple(Icons.Outlined.Code, "Programming", "Learn by doing"))) }
private fun approvalLabel(id: String): String = when (id) {
 "auto_edit" -> "Auto-edit"
 "yolo" -> "YOLO"
 "plan" -> "Plan"
 else -> "Ask for approval"
}

@Composable fun SettingsScreen(go: (String) -> Unit, state: RuntimeState, actions: UiActions) {
 val context = LocalContext.current
 val key = SettingsStore.apiKey(context)
 val model = SettingsStore.model(context)
 val approval = SettingsStore.approvalMode(context)
 Page("Settings") {
  Item(Icons.Outlined.Terminal, "Gemini CLI", if (state.ready) "On-device backend ready" else "Starting…") {
   Text(if (state.ready) "Online" else "…", color = LocalPal.current.accent)
  }
  Head("General")
  Nav(Icons.Outlined.Palette, "Appearance", "Theme and animations") { go("appearance") }
  Nav(Icons.Outlined.Memory, "Model", model) { go("model") }
  Nav(Icons.Outlined.Extension, "Connected apps") { go("extensions") }
  Nav(Icons.Outlined.Lock, "Privacy & safety") { go("privacy") }
  Head("CLI")
  Nav(Icons.Outlined.Terminal, "Backend", if (state.ready) "127.0.0.1:${state.port}" else "starting…") {}
  Nav(Icons.Outlined.Key, "API key", if (key.isBlank()) "Not set" else "••••${key.takeLast(4)}") { go("apiKey") }
  Nav(Icons.Outlined.Shield, "Tool approval", approvalLabel(approval)) { go("approval") }
  Nav(Icons.Outlined.UploadFile, "Import file", "Add a file to the workspace") { actions.importFile() }
  Head("About")
  Nav(Icons.Outlined.Info, "About & licences") { go("about") }
  Nav(Icons.Outlined.RestartAlt, "Restart app") { actions.restartApp() }
  Nav(Icons.Outlined.PowerSettingsNew, "Exit") { actions.exitApp() }
 }
}

@Composable fun ApiKeyScreen(back: () -> Unit) {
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

@Composable fun ApprovalScreen(back: () -> Unit) {
 val context = LocalContext.current
 var current by remember { mutableStateOf(SettingsStore.approvalMode(context)) }
 val options = listOf(
  "default" to "Ask for approval",
  "auto_edit" to "Auto-edit (file edits)",
  "yolo" to "YOLO (all tools)",
  "plan" to "Plan (read-only)",
 )
 Page("Tool approval", back) {
  Text("Headless turns cannot show approval prompts. Choose how much the CLI may do on its own.", color = LocalPal.current.sub, fontSize = 13.sp)
  options.forEach { (id, label) ->
   Opt(label, null, current == id) {
    SettingsStore.setApprovalMode(context, id)
    current = id
    back()
   }
  }
 }
}

@Composable fun ModelSettingsScreen(back: () -> Unit) {
 val context = LocalContext.current
 var value by remember { mutableStateOf(SettingsStore.model(context)) }
 Page("Model", back) {
  OutlinedTextField(
   value = value,
   onValueChange = { value = it },
   modifier = Modifier.fillMaxWidth(),
   label = { Text("Gemini model ID") },
   singleLine = true,
  )
  Spacer(Modifier.height(8.dp))
  Text("Default: ${SettingsStore.DEFAULT_MODEL}. Use a model your API key can access.", color = LocalPal.current.sub, fontSize = 13.sp)
  Button({ SettingsStore.setModel(context, value.trim().ifBlank { SettingsStore.DEFAULT_MODEL }); back() }, Modifier.padding(top = 12.dp)) { Text("Save") }
 }
}
@Composable fun AppearanceScreen(mode: Int, set: (Int) -> Unit, anim: Boolean, setAnim: (Boolean) -> Unit, back: () -> Unit) = Page("Appearance", back) {
 Head("Theme"); listOf("Dark", "Light", "System default").forEachIndexed { i, s -> Opt(s, null, mode == i) { set(i) } }
 Head("Motion"); Item(Icons.Outlined.Animation, "Response animations", "Orbiting dots and shimmer status", { setAnim(!anim) }) { Switch(anim, setAnim) } }
@Composable fun ModelScreen(sel: Int, set: (Int) -> Unit, back: () -> Unit) = Page("Model", back) { Models.forEachIndexed { i, m -> Opt(m.first, m.second, sel == i, m.third) { if (!m.third) set(i) } } }
@Composable fun PrivacyScreen(back: () -> Unit) = Page("Privacy & safety", back) { Tog(Icons.Outlined.Fingerprint, "Require biometrics"); Tog(Icons.Outlined.VisibilityOff, "Hide in recents", null, true); Nav(Icons.Outlined.Download, "Export chats") {}; Nav(Icons.Outlined.Delete, "Clear local data") {} }
@Composable fun ExtensionsScreen(back: () -> Unit) = Page("Connected apps", back) { listOf(Icons.Outlined.Search to "Google Search", Icons.Outlined.Map to "Google Maps", Icons.Outlined.Mail to "Gmail", Icons.Outlined.Folder to "Google Drive", Icons.Outlined.PlayArrow to "YouTube", Icons.Outlined.Terminal to "MCP servers").forEach { Tog(it.first, it.second, null, true) } }
@Composable fun AboutScreen(back: () -> Unit) = Page("About", back) { Row(Modifier.padding(12.dp), verticalAlignment = CenterVertically) { GeminiStar(40.dp); Spacer(Modifier.width(16.dp)); Column { Text("Gemini UI", fontSize = 20.sp, color = LocalPal.current.text); Text("Version ${BuildConfig.VERSION_NAME} · Material 3", color = LocalPal.current.sub) } }
 Nav(Icons.Outlined.Description, "Open-source licences") {}; Nav(Icons.Outlined.Gavel, "Terms of service") {}; Nav(Icons.Outlined.Shield, "Privacy policy") {} }
