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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.*

class Turn(val q: String) { var phase by mutableIntStateOf(0); var text by mutableStateOf(""); var status by mutableStateOf("Thinking") } // 0 thinking, 1 streaming, 2 done
val Models = listOf(Triple("Auto", "Adapts to your needs", false), Triple("Everyday help", "4 Hydrogen", true), Triple("Deeper analysis", "4 Neon", true), Triple("Code & complex work", "4 Carbon", true))

@Composable fun ModelPill(sel: Int, onSel: (Int) -> Unit) {
 val p = LocalPal.current; var open by remember { mutableStateOf(false) }
 Box {
  Row(Modifier.clip(RoundedCornerShape(20.dp)).background(if (open) p.chip else Color.Transparent).clickable { open = true }.padding(14.dp, 10.dp), verticalAlignment = CenterVertically) {
   Text(Models[sel].first, color = p.text, fontSize = 15.sp); Icon(if (open) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown, null, tint = p.text) }
  DropdownMenu(open, { open = false }, containerColor = p.input, shape = RoundedCornerShape(20.dp)) {
   Models.forEachIndexed { i, m -> DropdownMenuItem({ Column { Text(m.first, color = p.text); Text(m.second, color = p.sub, fontSize = 14.sp) } },
    { if (!m.third) { onSel(i); open = false } }, leadingIcon = { if (i == sel) Icon(Icons.Outlined.Check, null, tint = p.text) else if (m.third) Icon(Icons.Outlined.Lock, null, tint = p.sub) else Spacer(Modifier.size(24.dp)) }) } } } }

@Composable fun Composer(sel: Int, onSel: (Int) -> Unit, onSend: (String) -> Unit) {
 val p = LocalPal.current; var t by remember { mutableStateOf("") }
 Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(32.dp)).background(p.input).padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = CenterVertically) {
  IconButton({}) { Icon(Icons.Outlined.Add, null, tint = p.text) }
  Box(Modifier.weight(1f)) { if (t.isEmpty()) Text("Ask Gemini", color = p.sub, fontSize = 18.sp)
   BasicTextField(t, { t = it }, Modifier.fillMaxWidth(), textStyle = TextStyle(color = p.text, fontSize = 18.sp), cursorBrush = SolidColor(p.text)) }
  ModelPill(sel, onSel)
  IconButton({ if (t.isNotBlank()) { onSend(t); t = "" } }) { Icon(if (t.isBlank()) Icons.Outlined.Mic else Icons.Outlined.Send, null, tint = p.text) } } }

@Composable fun UserBox(q: String) { val p = LocalPal.current
 Row(Modifier.fillMaxWidth(), Arrangement.End) { Text(q, Modifier.widthIn(max = 520.dp).clip(RoundedCornerShape(24.dp)).background(p.bubble).padding(18.dp, 12.dp), color = p.text, fontSize = 16.sp) } }

@Composable fun GeminiBox(t: Turn) {
 val p = LocalPal.current
 Row(Modifier.fillMaxWidth()) {
  Box(Modifier.size(40.dp), Alignment.Center) { if (t.phase < 2 && MotionOn) OrbitDots(40.dp) else GeminiStar(26.dp) }; Spacer(Modifier.width(14.dp))
  Column(Modifier.weight(1f).padding(top = 8.dp)) {
   if (t.phase == 0) StatusText(t.status + "…") else Text(t.text, color = p.text, fontSize = 16.sp, lineHeight = 26.sp)
   if (t.phase == 2) Row(Modifier.padding(top = 8.dp)) { listOf(Icons.Outlined.ThumbUp, Icons.Outlined.ThumbDown, Icons.Outlined.Share, Icons.Outlined.Refresh, Icons.Outlined.MoreVert).forEach { IconButton({}) { Icon(it, null, tint = p.sub) } } } } } }

@Composable fun ChatScreen(turns: MutableList<Turn>, sel: Int, onSel: (Int) -> Unit, onSend: (String) -> Unit) {
 val p = LocalPal.current; val send = { q: String -> onSend(q); Unit }
 Box(Modifier.fillMaxSize(), Alignment.TopCenter) {
  if (turns.isEmpty()) Column(Modifier.widthIn(max = 760.dp).fillMaxSize().padding(24.dp), Arrangement.Center, Alignment.CenterHorizontally) {
   Text("Where should we start?", color = p.text, fontSize = 34.sp); Spacer(Modifier.height(32.dp)); Composer(sel, onSel, send); Spacer(Modifier.height(16.dp))
   var mode by remember { mutableIntStateOf(0) }
   Row { listOf("Chat", "Task").forEachIndexed { i, s -> Text(s, Modifier.clip(RoundedCornerShape(24.dp)).background(if (mode == i) p.chip else Color.Transparent).clickable { mode = i }.padding(24.dp, 16.dp), color = p.text, fontSize = 16.sp) } }
   Spacer(Modifier.height(24.dp))
   listOf(Icons.Outlined.Newspaper to "Send me a 5-minute morning briefing", Icons.Outlined.FitnessCenter to "Build a fitness plan that fits my week", Icons.Outlined.MenuBook to "Walk me through basic guitar chords").forEach { (ic, s) ->
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable { send(s) }.padding(horizontal = 40.dp, vertical = 14.dp), verticalAlignment = CenterVertically) { Icon(ic, null, tint = p.text); Spacer(Modifier.width(16.dp)); Text(s, color = p.text, fontSize = 16.sp) } } }
  else Column(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
   val ls = rememberLazyListState(); LaunchedEffect(turns.size, turns.lastOrNull()?.text?.length) { ls.animateScrollToItem(turns.size * 2 - 1) }
   LazyColumn(Modifier.weight(1f).padding(horizontal = 20.dp), ls, verticalArrangement = Arrangement.spacedBy(24.dp), contentPadding = PaddingValues(vertical = 24.dp)) { turns.forEach { t -> item { UserBox(t.q) }; item { GeminiBox(t) } } }
   Box(Modifier.padding(16.dp)) { Composer(sel, onSel, send) } } } }
