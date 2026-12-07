package com.gemini.ui
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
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

/** Rustbucket's thinking mark: a rotating gear core with a rust-orange pulse. */
@Composable fun RustbucketThinking(size: Dp = 40.dp) {
    val t = rememberInfiniteTransition(label = "rust-thinking")
    val spin by t.animateFloat(0f, 360f, infiniteRepeatable(tween(2600, easing = LinearEasing)), label = "spin")
    val pulse by t.animateFloat(0.72f, 1.12f, infiniteRepeatable(tween(900, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "pulse")
    val spark by t.animateFloat(0f, 360f, infiniteRepeatable(tween(1700, easing = LinearEasing)), label = "spark")
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val c = Offset(w / 2f, w / 2f)
        drawCircle(
            Brush.radialGradient(
                listOf(Color(0xFFFF9D4D).copy(alpha = 0.34f * pulse), Color.Transparent),
                c,
                w * 0.55f,
            ),
            w * 0.55f,
            c,
        )
        rotate(spin) {
            val teeth = 10
            repeat(teeth) { i ->
                val angle = Math.toRadians((i * 360.0 / teeth)).toFloat()
                val inner = w * 0.24f
                val outer = w * 0.34f
                drawLine(
                    Color(0xFFFFB26B).copy(alpha = 0.85f),
                    Offset(c.x + cos(angle) * inner, c.y + sin(angle) * inner),
                    Offset(c.x + cos(angle) * outer, c.y + sin(angle) * outer),
                    strokeWidth = w * 0.055f,
                    cap = StrokeCap.Round,
                )
            }
            drawCircle(Color(0xFF2B1C12), w * 0.22f, c)
            drawCircle(Color(0xFFFF9D4D), w * 0.19f, c, style = Stroke(width = w * 0.045f))
            drawCircle(Color(0xFFFFD6B0), w * 0.055f, c)
        }
        repeat(3) { i ->
            val a = Math.toRadians((spark + i * 120.0)).toFloat()
            val r = w * (0.38f + 0.04f * sin(spark * 2f + i))
            drawCircle(
                Color(0xFFFFC08A).copy(alpha = 0.55f + 0.35f * pulse),
                w * 0.026f,
                Offset(c.x + cos(a) * r, c.y + sin(a) * r),
            )
        }
    }
}

/** Orange animated Rustbucket status line, distinct from Gemini's white shimmer. */
@Composable fun RustbucketStatus(text: String) {
    val tr = rememberInfiniteTransition(label = "rust-status")
    val x by tr.animateFloat(-220f, 760f, infiniteRepeatable(tween(1700, easing = LinearEasing)), label = "x")
    Text(
        text,
        style = TextStyle(
            brush = Brush.linearGradient(
                listOf(Color(0xFFB45300), Color(0xFFFFD6B0), Color(0xFFFF9D4D), Color(0xFFB45300)),
                Offset(x, 0f),
                Offset(x + 260f, 0f),
            ),
            fontSize = 16.sp,
        ),
    )
}
