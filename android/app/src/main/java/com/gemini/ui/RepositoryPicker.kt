package com.gemini.ui

import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.geminicli.android.GithubStore
import dev.geminicli.android.RepositoryOption
import dev.geminicli.android.RepositoryWorkspace
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.UiActions

@Composable
fun RepositoryPickerDialog(actions: UiActions) {
    if (!RuntimeState.repositoryPickerOpen) return
    val context = LocalContext.current
    val p = LocalPal.current
    val main = remember { Handler(Looper.getMainLooper()) }
    var query by remember { mutableStateOf("") }
    val repos = RuntimeState.repositories.filter {
        query.isBlank() || it.fullName.contains(query, ignoreCase = true)
    }
    Dialog(
        onDismissRequest = { if (!RuntimeState.repositoryBusy) RuntimeState.closeRepositoryPicker() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            Modifier.fillMaxWidth().fillMaxHeight(0.92f),
            shape = RoundedCornerShape(28.dp),
            color = p.bg,
        ) {
            Column(Modifier.fillMaxSize().padding(18.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(42.dp).clip(RoundedCornerShape(14.dp)).background(p.chip),
                        Alignment.Center,
                    ) {
                        GithubIcon(24.dp, p.text)
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text("Connect a repository", color = p.text, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
                        Text("Choose an isolated GitHub workspace", color = p.sub, fontSize = 12.sp)
                    }
                    IconButton({ RuntimeState.closeRepositoryPicker() }, enabled = !RuntimeState.repositoryBusy) {
                        Icon(Icons.Outlined.Close, "Close", tint = p.sub)
                    }
                }
                Spacer(Modifier.height(14.dp))
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("Search repositories") },
                    leadingIcon = { Icon(Icons.Outlined.Search, null) },
                    singleLine = true,
                    shape = RoundedCornerShape(16.dp),
                )
                if (RuntimeState.repositoryBusy) {
                    Spacer(Modifier.height(12.dp))
                    LinearProgressIndicator(Modifier.fillMaxWidth(), color = p.accent, trackColor = p.chip)
                    Text(
                        RuntimeState.repositoryMessage.ifBlank { "Preparing workspace…" },
                        color = p.sub,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
                Spacer(Modifier.height(12.dp))
                when {
                    RuntimeState.repositoryLoading -> Box(Modifier.fillMaxWidth().weight(1f), Alignment.Center) {
                        CircularProgressIndicator(color = p.accent)
                    }
                    RuntimeState.repositoryError != null -> Box(Modifier.fillMaxWidth().weight(1f), Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(Icons.Outlined.ErrorOutline, null, tint = Color(0xFFFF8A80))
                            Text(
                                RuntimeState.repositoryError ?: "Could not load repositories",
                                color = p.sub,
                                fontSize = 14.sp,
                                modifier = Modifier.padding(12.dp),
                            )
                            Button({
                                val token = GithubStore.token(context)
                                if (token.isNotBlank()) RepositoryWorkspace.openPicker(context, token)
                            }) { Text("Retry") }
                        }
                    }
                    repos.isEmpty() -> Box(Modifier.fillMaxWidth().weight(1f), Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(Icons.Outlined.FolderOff, null, tint = p.sub)
                            Text(
                                if (query.isBlank()) "No repositories available" else "No matches for \"$query\"",
                                color = p.sub,
                                fontSize = 14.sp,
                                modifier = Modifier.padding(12.dp),
                            )
                            val install = dev.geminicli.android.GithubAppConfig.installUrl()
                            if (install.isNotBlank()) {
                                Button({ actions.openUrl(install) }) { Text("Install the GitHub App") }
                            }
                        }
                    }
                    else -> LazyColumn(
                        Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(repos, key = { it.fullName }) { repo ->
                            RepoRow(repo, enabled = !RuntimeState.repositoryBusy) {
                                val token = GithubStore.token(context)
                                if (token.isBlank()) {
                                    Toast.makeText(context, "Connect GitHub first", Toast.LENGTH_SHORT).show()
                                    return@RepoRow
                                }
                                RuntimeState.setRepositoryBusy(true, "Downloading ${repo.fullName}…")
                                RepositoryWorkspace.prepare(
                                    context,
                                    repo.fullName,
                                    token,
                                    onProgress = { message ->
                                        main.post { RuntimeState.setRepositoryBusy(true, message) }
                                    },
                                    onDone = { result ->
                                        main.post {
                                            result.onSuccess {
                                                RuntimeState.closeRepositoryPicker()
                                                RuntimeState.bumpHistory()
                                                Toast.makeText(
                                                    context,
                                                    "Repository ready: ${repo.fullName}",
                                                    Toast.LENGTH_SHORT,
                                                ).show()
                                            }.onFailure {
                                                RuntimeState.updateRepositoryError(
                                                    it.message ?: "Repository download failed",
                                                )
                                            }
                                        }
                                    },
                                )
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    "Files are downloaded into an isolated workspace. Your original GitHub branch is unchanged until Gemini pushes.",
                    color = p.sub,
                    fontSize = 11.sp,
                )
            }
        }
    }
}

@Composable
private fun RepoRow(repo: RepositoryOption, enabled: Boolean, onClick: () -> Unit) {
    val p = LocalPal.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(p.input)
            .clickable(enabled = enabled, onClick = onClick).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(p.chip),
            Alignment.Center,
        ) {
            GithubIcon(20.dp, p.text)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    repo.fullName,
                    color = p.text,
                    fontSize = 15.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (repo.private) {
                    Spacer(Modifier.width(6.dp))
                    Icon(Icons.Outlined.Lock, "Private", tint = p.sub, modifier = Modifier.size(13.dp))
                }
            }
            Text(
                "${repo.defaultBranch}${if (repo.updatedAt.length >= 10) " · ${repo.updatedAt.take(10)}" else ""}",
                color = p.sub,
                fontSize = 11.sp,
            )
        }
        Icon(Icons.Outlined.ChevronRight, null, tint = p.accent)
    }
}
