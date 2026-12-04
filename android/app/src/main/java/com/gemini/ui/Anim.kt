package com.gemini.ui
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.*
import kotlin.math.*

/** Gemini's "responding" loader: 8 lit spheres orbiting in 3D (perspective scale + depth fade + tilt). */
@Composable fun OrbitDots(size: Dp = 40.dp) {
 val t = rememberInfiniteTransition(label = "orbit")
 val a by t.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(2400, easing = LinearEasing)), label = "a")
 val cols = listOf(GBlue, GPurple, GRed, GYellow)
 Canvas(Modifier.size(size)) {
  val w = this.size.width; val n = 8; val r = w * 0.34f
  (0 until n).map { i -> val th = a + i * 2 * PI.toFloat() / n; Triple(i, cos(th), sin(th)) }.sortedBy { it.third }.forEach { (i, x, z) ->
   val depth = (z + 1) / 2; val rad = w * 0.085f * (0.55f + 0.7f * depth)
   val c = Offset(w / 2 + r * x, w / 2 + r * 0.38f * z + r * 0.18f * x)
   drawCircle(Brush.radialGradient(listOf(Color.White.copy(0.95f), cols[i % 4]), Offset(c.x - rad * .3f, c.y - rad * .3f), rad * 1.5f), rad, c, alpha = 0.3f + 0.7f * depth) } } }

/** Shimmering status line ("Thinking…", "Searching the web…") */
@Composable fun StatusText(t: String) {
 val p = LocalPal.current; val tr = rememberInfiniteTransition(label = "sh")
 val x by tr.animateFloat(-200f, 700f, infiniteRepeatable(tween(1500, easing = LinearEasing)), label = "x")
 Text(t, style = TextStyle(brush = Brush.linearGradient(listOf(p.sub.copy(0.5f), p.text, p.sub.copy(0.5f)), Offset(x, 0f), Offset(x + 220f, 0f)), fontSize = 16.sp)) }
