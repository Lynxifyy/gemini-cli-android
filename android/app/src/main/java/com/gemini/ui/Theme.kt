package com.gemini.ui
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.size
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

class Pal(val bg: Color, val glow: Color, val input: Color, val chip: Color, val text: Color, val sub: Color, val bubble: Color, val upgrade: Color, val onUpgrade: Color, val accent: Color, val dark: Boolean)
val DarkPal = Pal(Color(0xFF131314), Color(0xFF16277A), Color(0xFF1E1F20), Color(0xFF333537), Color(0xFFE3E3E3), Color(0xFFC4C7C5), Color(0xFF282A2C), Color(0xFF0842A0), Color(0xFFD3E3FD), Color(0xFFA8C7FA), true)
val LightPal = Pal(Color(0xFFFFFFFF), Color(0xFFBFD3FF), Color(0xFFF0F4F9), Color(0xFFDDE3EA), Color(0xFF1F1F1F), Color(0xFF444746), Color(0xFFE9EEF6), Color(0xFF0B57D0), Color.White, Color(0xFF0B57D0), false)
val LocalPal = staticCompositionLocalOf { DarkPal }
val GBlue = Color(0xFF4285F4); val GPurple = Color(0xFF9B72CB); val GRed = Color(0xFFD96570); val GYellow = Color(0xFFF9AB00)

@Composable fun GeminiTheme(dark: Boolean, c: @Composable () -> Unit) {
 val p = if (dark) DarkPal else LightPal
 val cs = if (dark) darkColorScheme(primary = p.accent, background = p.bg, surface = p.bg, onSurface = p.text) else lightColorScheme(primary = p.accent, background = p.bg, surface = p.bg, onSurface = p.text)
 CompositionLocalProvider(LocalPal provides p) { MaterialTheme(cs, content = c) } }

// website look: flat bg, with a soft navy radial glow behind the empty/home state
fun Modifier.pageBg(p: Pal, glow: Boolean) = background(p.bg).drawBehind { if (glow) drawRect(Brush.radialGradient(listOf(p.glow.copy(alpha = if (p.dark) 0.55f else 0.65f), Color.Transparent), Offset(size.width / 2, size.height * 0.55f), size.maxDimension * 0.62f)) }

@Composable fun GeminiStar(size: Dp = 28.dp) = Canvas(Modifier.size(size)) {
 val w = this.size.width; val c = w / 2
 val path = Path().apply { moveTo(c, 0f); quadraticBezierTo(c, c, w, c); quadraticBezierTo(c, c, c, w); quadraticBezierTo(c, c, 0f, c); quadraticBezierTo(c, c, c, 0f); close() }
 drawPath(path, Brush.linearGradient(listOf(GBlue, GPurple, GRed, GYellow), Offset(0f, 0f), Offset(w, w))) }
var MotionOn by mutableStateOf(true)
