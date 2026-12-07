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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.geminicli.android.UiAppearance

class Pal(
    val bg: Color,
    val glow: Color,
    val input: Color,
    val chip: Color,
    val text: Color,
    val sub: Color,
    val bubble: Color,
    val accent: Color,
    val dark: Boolean,
    val corner: Dp = 24.dp,
)

val DarkPal = Pal(Color(0xFF131314), Color(0xFF16277A), Color(0xFF1E1F20), Color(0xFF333537), Color(0xFFE3E3E3), Color(0xFFC4C7C5), Color(0xFF282A2C), Color(0xFFA8C7FA), true)
val LightPal = Pal(Color(0xFFFFFFFF), Color(0xFFBFD3FF), Color(0xFFF0F4F9), Color(0xFFDDE3EA), Color(0xFF1F1F1F), Color(0xFF444746), Color(0xFFE9EEF6), Color(0xFF0B57D0), false)
val RustbucketDarkPal = Pal(Color(0xFF0B0806), Color(0xFF8A3A00), Color(0xFF1F1712), Color(0xFF35251B), Color(0xFFFFE9D6), Color(0xFFC9AE99), Color(0xFF2B1C12), Color(0xFFFF9D4D), true)
val RustbucketLightPal = Pal(Color(0xFFFFF6EC), Color(0xFFFFB26B), Color(0xFFFFE8D2), Color(0xFFFFD6B0), Color(0xFF2A1708), Color(0xFF6B4A2F), Color(0xFFFFDDC0), Color(0xFFB45300), false)
val LocalPal = staticCompositionLocalOf { DarkPal }
val GBlue = Color(0xFF4285F4); val GPurple = Color(0xFF9B72CB); val GRed = Color(0xFFD96570); val GYellow = Color(0xFFF9AB00)

private val Accents = mapOf(
    "blue" to Color(0xFFA8C7FA),
    "violet" to Color(0xFFD0BCFF),
    "emerald" to Color(0xFF8FE3B0),
    "amber" to Color(0xFFFFD18A),
    "rose" to Color(0xFFFFB4C8),
    "cyan" to Color(0xFF8DE5F2),
)

fun accentColor(name: String, dark: Boolean): Color {
    if (!dark) return when (name) {
        "violet" -> Color(0xFF6750A4)
        "emerald" -> Color(0xFF1B6B3A)
        "amber" -> Color(0xFF8A5A00)
        "rose" -> Color(0xFF9C3D5C)
        "cyan" -> Color(0xFF00677A)
        else -> Color(0xFF0B57D0)
    }
    return Accents[name] ?: Accents.getValue("blue")
}

fun appearancePalette(dark: Boolean, appearance: UiAppearance, rustbucket: Boolean = false): Pal {
    val base = if (dark) DarkPal else LightPal
    if (rustbucket) {
        val corner = when (appearance.bubble) {
            "square" -> 8.dp
            "minimal" -> 14.dp
            else -> 24.dp
        }
        val rust = if (dark) RustbucketDarkPal else RustbucketLightPal
        return Pal(
            bg = rust.bg,
            glow = rust.glow,
            input = rust.input,
            chip = rust.chip,
            text = rust.text,
            sub = rust.sub,
            bubble = if (appearance.bubble == "minimal") rust.input else rust.bubble,
            accent = rust.accent,
            dark = dark,
            corner = corner,
        )
    }
    val accent = accentColor(appearance.accent, dark)
    val bg = when {
        dark && appearance.amoled -> Color.Black
        dark -> base.bg
        appearance.amoled -> Color(0xFFF8FAFD)
        else -> base.bg
    }
    val corner = when (appearance.bubble) {
        "square" -> 8.dp
        "minimal" -> 14.dp
        else -> 24.dp
    }
    return Pal(
        bg = bg,
        glow = base.glow,
        input = base.input,
        chip = base.chip,
        text = base.text,
        sub = base.sub,
        bubble = if (appearance.bubble == "minimal") base.input else base.bubble,
        accent = accent,
        dark = dark,
        corner = corner,
    )
}

@Composable
fun GeminiTheme(
    dark: Boolean,
    appearance: UiAppearance = UiAppearance(),
    rustbucket: Boolean = false,
    c: @Composable () -> Unit,
) {
    val p = appearancePalette(dark, appearance, rustbucket)
    val cs = if (dark) darkColorScheme(primary = p.accent, background = p.bg, surface = p.bg, onSurface = p.text) else lightColorScheme(primary = p.accent, background = p.bg, surface = p.bg, onSurface = p.text)
    val base = LocalDensity.current
    val densityFactor = when (appearance.density) {
        "compact" -> 0.9f
        "spacious" -> 1.1f
        else -> 1f
    }
    val scaled = Density(
        base.density * densityFactor,
        (base.fontScale * appearance.fontScale).coerceIn(0.75f, 1.8f),
    )
    CompositionLocalProvider(LocalPal provides p, LocalDensity provides scaled) {
        MaterialTheme(cs, content = c)
    }
}

// website look: flat bg, with a soft navy radial glow behind the empty/home state
fun Modifier.pageBg(p: Pal, glow: Boolean) = background(p.bg).drawBehind { if (glow) drawRect(Brush.radialGradient(listOf(p.glow.copy(alpha = if (p.dark) 0.55f else 0.65f), Color.Transparent), Offset(size.width / 2, size.height * 0.55f), size.maxDimension * 0.62f)) }

@Composable fun GeminiStar(size: Dp = 28.dp) = Canvas(Modifier.size(size)) {
 val w = this.size.width; val c = w / 2
 val path = Path().apply { moveTo(c, 0f); quadraticBezierTo(c, c, w, c); quadraticBezierTo(c, c, c, w); quadraticBezierTo(c, c, 0f, c); quadraticBezierTo(c, c, c, 0f); close() }
 drawPath(path, Brush.linearGradient(listOf(GBlue, GPurple, GRed, GYellow), Offset(0f, 0f), Offset(w, w))) }
var MotionOn by mutableStateOf(true)
