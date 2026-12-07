package com.gemini.ui

import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Circle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.*
import dev.geminicli.android.GithubStore
import dev.geminicli.android.ProfileStore
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.UiActions

@Composable
fun SetupWizard(actions: UiActions, onDone: () -> Unit) {
    val context = LocalContext.current
    val p = LocalPal.current
    var step by remember { mutableIntStateOf(0) }
    var model by remember { mutableStateOf(SettingsStore.model(context)) }
    var approval by remember { mutableStateOf(SettingsStore.approvalMode(context)) }
    var language by remember { mutableStateOf(SettingsStore.language(context)) }

    Box(
        Modifier.fillMaxSize().pageBg(p, true).systemBarsPadding(),
        Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 620.dp).fillMaxWidth()
                .verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            WizardDots(step)
            Spacer(Modifier.height(24.dp))
            AnimatedContent(
                targetState = step,
                transitionSpec = {
                    (slideInHorizontally { it / 3 } + fadeIn()) togetherWith
                        (slideOutHorizontally { -it / 3 } + fadeOut())
                },
                label = "setup",
            ) { current ->
                when (current) {
                    0 -> LanguageStep(
                        language,
                        onLanguage = {
                            language = it
                            SettingsStore.setLanguage(context, it)
                        },
                        onNext = { step = 1 },
                    )
                    1 -> SignInStep(
                        actions,
                        onNext = { step = 2 },
                    )
                    2 -> ModelStep(
                        model,
                        onModel = {
                            model = it
                            SettingsStore.setModel(context, it)
                        },
                        onNext = { step = 3 },
                    )
                    3 -> ApprovalStep(
                        approval,
                        onApproval = {
                            approval = it
                            SettingsStore.setApprovalMode(context, it)
                        },
                        onNext = { step = 4 },
                    )
                    else -> FinishedStep {
                        SettingsStore.setSetupComplete(context, true)
                        onDone()
                    }
                }
            }
        }
    }
}

@Composable
private fun WizardDots(step: Int) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(5) { index ->
            val active = index <= step
            Box(
                Modifier
                    .width(if (index == step) 28.dp else 8.dp)
                    .height(8.dp)
                    .clip(CircleShape)
                    .background(
                        if (active) LocalPal.current.accent else LocalPal.current.chip,
                    ),
            )
        }
    }
}

@Composable
private fun LanguageStep(language: String, onLanguage: (String) -> Unit, onNext: () -> Unit) {
    val p = LocalPal.current
    val options = listOf(
        "en" to ("English" to "Default language"),
        "es" to ("Español" to "Interfaz en español"),
        "fr" to ("Français" to "Interface en français"),
        "de" to ("Deutsch" to "Deutsche Oberfläche"),
        "ja" to ("日本語" to "日本語のインターフェース"),
        "zh" to ("中文" to "中文界面"),
    )
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Choose your language", color = p.text, fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
        Text(
            "You can change this later in Settings.",
            color = p.sub,
            fontSize = 14.sp,
            modifier = Modifier.padding(top = 6.dp, bottom = 18.dp),
        )
        options.forEach { (id, pair) ->
            SelectRow(
                title = pair.first,
                subtitle = pair.second,
                selected = language == id,
                onClick = { onLanguage(id) },
            )
        }
        Spacer(Modifier.height(20.dp))
        Button(onNext, Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(18.dp)) {
            Text("Continue")
        }
    }
}

@Composable
private fun SignInStep(actions: UiActions, onNext: () -> Unit) {
    val p = LocalPal.current
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        val pulse by rememberInfiniteTransition(label = "pulse").animateFloat(
            0.94f,
            1.06f,
            infiniteRepeatable(tween(1800, easing = FastOutSlowInEasing), RepeatMode.Reverse),
            label = "pulse",
        )
        Box(Modifier.scale(pulse)) { GeminiStar(72.dp) }
        Spacer(Modifier.height(20.dp))
        Text("Welcome to Gemini", color = p.text, fontSize = 32.sp, fontWeight = FontWeight.SemiBold)
        Text(
            "Sign in to sync your chats and connect your code.",
            color = p.sub,
            fontSize = 15.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 8.dp, bottom = 24.dp),
        )
        BrandButton(
            label = if (ProfileStore.signedIn) {
                "Signed in as ${ProfileStore.email.ifBlank { "Google" }}"
            } else "Sign in with Google",
            icon = { GoogleIcon(22.dp) },
            filled = !ProfileStore.signedIn,
        ) { actions.startGoogleSignIn() }
        Spacer(Modifier.height(12.dp))
        BrandButton(
            label = if (GithubStore.connected) {
                "Connected as ${GithubStore.login}"
            } else "Sign in with GitHub",
            icon = { GithubIcon(22.dp, if (GithubStore.connected) p.text else Color.Black) },
            filled = !GithubStore.connected,
            darkIcon = GithubStore.connected,
        ) { actions.startGithubSignIn() }
        Spacer(Modifier.height(22.dp))
        Button(onNext, Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(18.dp)) {
            Text("Continue")
        }
        TextButton(onNext, Modifier.padding(top = 6.dp)) { Text("Skip for now", color = p.sub) }
    }
}

@Composable
private fun BrandButton(
    label: String,
    icon: @Composable () -> Unit,
    filled: Boolean,
    darkIcon: Boolean = false,
    onClick: () -> Unit,
) {
    val p = LocalPal.current
    val shape = RoundedCornerShape(18.dp)
    val bg = if (filled) Color.White else p.input
    val fg = if (filled) Color(0xFF1F1F1F) else p.text
    Row(
        Modifier.fillMaxWidth().height(54.dp).clip(shape).background(bg).clickable(onClick = onClick)
            .padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        icon()
        Spacer(Modifier.width(12.dp))
        Text(label, color = fg, fontSize = 16.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun ModelStep(model: String, onModel: (String) -> Unit, onNext: () -> Unit) {
    val p = LocalPal.current
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Choose your default model", color = p.text, fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
        Text(
            "You can change this for every new chat.",
            color = p.sub,
            fontSize = 14.sp,
            modifier = Modifier.padding(top = 6.dp, bottom = 18.dp),
        )
        Models.forEach { choice ->
            SelectRow(
                title = choice.name,
                subtitle = choice.description,
                selected = model == choice.id,
                onClick = { onModel(choice.id) },
            )
        }
        Spacer(Modifier.height(20.dp))
        Button(onNext, Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(18.dp)) {
            Text("Continue")
        }
    }
}

@Composable
private fun ApprovalStep(approval: String, onApproval: (String) -> Unit, onNext: () -> Unit) {
    val p = LocalPal.current
    val options = listOf(
        "default" to ("Ask for approval" to "Review file edits and commands"),
        "auto_edit" to ("Auto-edit" to "Edit files without asking"),
        "yolo" to ("YOLO" to "Run every tool automatically"),
        "plan" to ("Plan only" to "Read-only research and planning"),
    )
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text("How should tools run?", color = p.text, fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
        Text(
            "You can change this later in Settings.",
            color = p.sub,
            fontSize = 14.sp,
            modifier = Modifier.padding(top = 6.dp, bottom = 18.dp),
        )
        options.forEach { (id, pair) ->
            SelectRow(pair.first, pair.second, approval == id) { onApproval(id) }
        }
        Spacer(Modifier.height(20.dp))
        Button(onNext, Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(18.dp)) {
            Text("Continue")
        }
    }
}

@Composable
private fun SelectRow(
    title: String,
    subtitle: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val p = LocalPal.current
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(18.dp))
            .background(if (selected) p.chip else p.input).clickable(onClick = onClick)
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (selected) Icons.Outlined.CheckCircle else Icons.Outlined.Circle,
            null,
            tint = if (selected) p.accent else p.sub,
        )
        Spacer(Modifier.width(12.dp))
        Column {
            Text(title, color = p.text, fontSize = 16.sp)
            Text(subtitle, color = p.sub, fontSize = 12.sp)
        }
    }
}

@Composable
private fun FinishedStep(onDone: () -> Unit) {
    val p = LocalPal.current
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(220.dp), Alignment.Center) {
            Sparkles()
            GeminiStar(92.dp)
        }
        Spacer(Modifier.height(18.dp))
        Text(
            "You're all finished!",
            color = p.text,
            fontSize = 34.sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        Text(
            "Gemini CLI is ready on your phone.",
            color = p.sub,
            fontSize = 15.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 8.dp, bottom = 26.dp),
        )
        Button(onDone, Modifier.fillMaxWidth().height(54.dp), shape = RoundedCornerShape(18.dp)) {
            Text("Start chatting")
        }
    }
}

@Composable
private fun Sparkles() {
    val transition = rememberInfiniteTransition(label = "sparkles")
    val turn by transition.animateFloat(
        0f,
        360f,
        infiniteRepeatable(tween(5200, easing = LinearEasing)),
        label = "turn",
    )
    val pulse by transition.animateFloat(
        0.35f,
        1f,
        infiniteRepeatable(tween(900, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "twinkle",
    )
    Canvas(Modifier.fillMaxSize()) {
        val center = Offset(size.width / 2, size.height / 2)
        val radius = size.minDimension * 0.38f
        repeat(9) { index ->
            val angle = Math.toRadians((turn + index * 40f).toDouble())
            val distance = radius * (0.8f + (index % 3) * 0.12f)
            val point = Offset(
                center.x + (Math.cos(angle) * distance).toFloat(),
                center.y + (Math.sin(angle) * distance).toFloat(),
            )
            val starSize = size.minDimension * (0.025f + (index % 3) * 0.012f) * pulse
            rotate((turn + index * 23f) % 360f, point) {
                val path = Path().apply {
                    moveTo(point.x, point.y - starSize)
                    quadraticBezierTo(point.x, point.y, point.x + starSize, point.y)
                    quadraticBezierTo(point.x, point.y, point.x, point.y + starSize)
                    quadraticBezierTo(point.x, point.y, point.x - starSize, point.y)
                    quadraticBezierTo(point.x, point.y, point.x, point.y - starSize)
                    close()
                }
                drawPath(
                    path,
                    Brush.linearGradient(
                        listOf(GBlue, GPurple, GRed, GYellow),
                        Offset(point.x - starSize, point.y - starSize),
                        Offset(point.x + starSize, point.y + starSize),
                    ),
                    alpha = 0.55f + 0.45f * pulse,
                )
            }
        }
    }
}
