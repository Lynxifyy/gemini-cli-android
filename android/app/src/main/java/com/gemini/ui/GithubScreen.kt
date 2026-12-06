package com.gemini.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddLink
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.geminicli.android.ChatBackup
import dev.geminicli.android.GithubAppConfig
import dev.geminicli.android.GithubDashboard
import dev.geminicli.android.GithubProfileStat
import dev.geminicli.android.GithubRepoStat
import dev.geminicli.android.GithubStatsCalculator
import dev.geminicli.android.GithubStore
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.UiActions

@Composable
fun GithubScreen(back: () -> Unit, actions: UiActions) {
    val context = LocalContext.current
    val p = LocalPal.current
    var query by remember { mutableStateOf("") }
    var confirmDisconnect by remember { mutableStateOf(false) }
    val connected = GithubStore.connected

    LaunchedEffect(connected, GithubStore.login, GithubStore.revision) {
        if (connected) GithubDashboard.refresh(context) else GithubDashboard.clear()
    }

    val profile = GithubDashboard.profile
    val repos = GithubDashboard.repos
    val stats = remember(profile, repos) { GithubStatsCalculator.from(profile, repos) }
    val visible = remember(repos, query) {
        val needle = query.trim().lowercase()
        if (needle.isBlank()) repos else repos.filter {
            it.name.lowercase().contains(needle) ||
                it.fullName.lowercase().contains(needle) ||
                it.description.lowercase().contains(needle) ||
                it.language.lowercase().contains(needle)
        }
    }

    Page("GitHub", back) {
        if (!connected) {
            GithubEmpty(actions)
        } else {
            GithubHeader(profile, GithubDashboard.loading) {
                GithubDashboard.refresh(context)
            }
            if (GithubDashboard.loading && repos.isEmpty()) {
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 24.dp),
                    horizontalArrangement = Arrangement.Center,
                ) {
                    CircularProgressIndicator(color = p.accent)
                }
            }
            GithubDashboard.error?.let { message ->
                Text(message, color = Color(0xFFFF8A80), fontSize = 13.sp, modifier = Modifier.padding(12.dp))
                Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton({ GithubDashboard.refresh(context) }) { Text("Try again") }
                    OutlinedButton({ actions.startGithubSignIn() }) { Text("Reconnect GitHub") }
                }
            }
            Head("Stats")
            StatRow(
                listOf(
                    "Repos" to stats.repoCount.toString(),
                    "Stars" to stats.stars.toString(),
                    "Forks" to stats.forks.toString(),
                ),
            )
            Spacer(Modifier.height(8.dp))
            StatRow(
                listOf(
                    "Followers" to stats.followers.toString(),
                    "Following" to stats.following.toString(),
                    "Languages" to stats.languages.toString(),
                ),
            )
            Text(
                buildString {
                    append(stats.badge)
                    if (stats.topLanguage.isNotBlank()) append(" · favourite language: ${stats.topLanguage}")
                    if (stats.openIssues > 0) append(" · ${stats.openIssues} open issues")
                },
                color = p.accent,
                fontSize = 12.sp,
                modifier = Modifier.padding(12.dp),
            )

            Head("Repositories (${repos.size})")
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp),
                label = { Text("Search repositories") },
                singleLine = true,
            )
            if (visible.isEmpty() && repos.isNotEmpty()) {
                Text("No repositories match \"$query\".", color = p.sub, fontSize = 13.sp, modifier = Modifier.padding(12.dp))
            } else {
                visible.forEach { repo -> RepoCard(repo, actions) }
            }

            Head("Account")
            OutlinedButton(
                { actions.openUrl("https://github.com/${GithubStore.login}") },
                Modifier.fillMaxWidth().padding(horizontal = 12.dp),
            ) {
                Icon(Icons.Outlined.Public, null)
                Spacer(Modifier.width(8.dp))
                Text("Open @${GithubStore.login} on GitHub")
            }
            if (GithubAppConfig.installUrl().isNotBlank()) {
                OutlinedButton(
                    { actions.openUrl(GithubAppConfig.installUrl()) },
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Icon(Icons.Outlined.AddLink, null)
                    Spacer(Modifier.width(8.dp))
                    Text("Install the GitHub App")
                }
            }
            OutlinedButton(
                { confirmDisconnect = true },
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
            ) { Text("Disconnect GitHub") }
        }
    }

    if (confirmDisconnect) {
        AlertDialog(
            onDismissRequest = { confirmDisconnect = false },
            title = { Text("Disconnect GitHub?") },
            text = {
                Text("Repository tools will stop working until you connect GitHub again. Chat history stays on this device.")
            },
            confirmButton = {
                TextButton({
                    confirmDisconnect = false
                    GithubStore.clear(context)
                    GithubDashboard.clear()
                    ChatBackup.schedule(context)
                    SettingsStore.setActiveWorkspace(context, "")
                }) { Text("Disconnect") }
            },
            dismissButton = {
                TextButton({ confirmDisconnect = false }) { Text("Cancel") }
            },
        )
    }
}

@Composable
private fun GithubEmpty(actions: UiActions) {
    val p = LocalPal.current
    Text(
        "Connect GitHub to browse your repositories, see your stars, forks and followers, and use repository tools in chat.",
        color = p.sub,
        fontSize = 14.sp,
    )
    Button(
        { actions.startGithubSignIn() },
        Modifier.fillMaxWidth().padding(top = 14.dp),
    ) {
        GithubIcon(20.dp, Color.Black)
        Spacer(Modifier.width(10.dp))
        Text("Connect GitHub")
    }
    Text(
        "GitHub is separate from your Google account. You do not need Google sign-in for GitHub tools.",
        color = p.sub,
        fontSize = 12.sp,
        modifier = Modifier.padding(top = 10.dp),
    )
}

@Composable
private fun GithubHeader(profile: GithubProfileStat?, loading: Boolean, refresh: () -> Unit) {
    val p = LocalPal.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        GithubIcon(44.dp, p.text)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            val displayName = profile?.name?.takeIf { it.isNotBlank() }
                ?: GithubStore.name.takeIf { it.isNotBlank() }
                ?: GithubStore.login
            val displayLogin = profile?.login?.takeIf { it.isNotBlank() } ?: GithubStore.login
            Text(displayName, color = p.text, fontSize = 22.sp)
            Text("@$displayLogin", color = p.sub, fontSize = 14.sp)
            profile?.bio?.takeIf { it.isNotBlank() }?.let {
                Text(it, color = p.sub, fontSize = 12.sp, modifier = Modifier.padding(top = 2.dp))
            }
        }
        TextButton({ refresh() }, enabled = !loading) {
            Icon(Icons.Outlined.Refresh, null)
            Spacer(Modifier.width(4.dp))
            Text(if (loading) "Loading" else "Refresh")
        }
    }
    Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Public, null, tint = p.accent, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(6.dp))
        Text("Connected as ${GithubStore.login}", color = p.accent, fontSize = 12.sp)
        if ((profile?.privateRepos ?: 0) > 0) {
            Spacer(Modifier.width(12.dp))
            Icon(Icons.Outlined.Lock, null, tint = p.sub, modifier = Modifier.size(14.dp))
            Spacer(Modifier.width(4.dp))
            Text("${profile?.privateRepos} private", color = p.sub, fontSize = 12.sp)
        }
    }
}

@Composable
private fun StatRow(items: List<Pair<String, String>>) {
    val p = LocalPal.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { (label, value) ->
            Column(
                Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(p.input).padding(12.dp),
            ) {
                Text(value, color = p.text, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                Text(label, color = p.sub, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun RepoCard(repo: GithubRepoStat, actions: UiActions) {
    val p = LocalPal.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(16.dp)).background(p.input)
            .clickable { if (repo.htmlUrl.isNotBlank()) actions.openUrl(repo.htmlUrl) }
            .padding(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(repo.name, color = p.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            if (repo.private) {
                Icon(Icons.Outlined.Lock, null, tint = p.sub, modifier = Modifier.size(15.dp))
                Spacer(Modifier.width(4.dp))
                Text("Private", color = p.sub, fontSize = 11.sp)
            } else if (repo.fork) {
                Text("Fork", color = p.sub, fontSize = 11.sp)
            }
        }
        if (repo.description.isNotBlank()) {
            Text(repo.description, color = p.sub, fontSize = 13.sp, modifier = Modifier.padding(top = 3.dp))
        }
        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("★ ${repo.stars}", color = p.accent, fontSize = 12.sp)
            Text("  ⑂ ${repo.forks}", color = p.sub, fontSize = 12.sp)
            if (repo.openIssues > 0) {
                Text("  ◉ ${repo.openIssues}", color = p.sub, fontSize = 12.sp)
            }
            if (repo.language.isNotBlank()) {
                Spacer(Modifier.weight(1f))
                Text(repo.language, color = p.sub, fontSize = 12.sp)
            }
        }
        Text(
            "Updated ${repo.updatedAt.take(10).ifBlank { "recently" }} · ${repo.defaultBranch}",
            color = p.sub,
            fontSize = 11.sp,
            modifier = Modifier.padding(top = 4.dp),
        )
    }
}
