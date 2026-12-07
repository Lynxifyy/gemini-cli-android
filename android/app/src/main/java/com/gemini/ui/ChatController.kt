package com.gemini.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.geminicli.android.ArtifactParser
import dev.geminicli.android.Attachment
import dev.geminicli.android.Bolix
import dev.geminicli.android.ChatClient
import dev.geminicli.android.ChatStore
import dev.geminicli.android.ChatWorkspace
import dev.geminicli.android.RateLimit
import dev.geminicli.android.RateLimitParser
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.SavedChat
import dev.geminicli.android.SavedTurn
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.WorkspaceFiles
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

class ChatController(
    private val context: Context,
    private val scope: CoroutineScope,
) {
    private var sessionId: String? = null
    private var chatId: String? = null
    private var createdAt: Long = 0L
    private var statusToken: Int = 0
    private var workspace: File? = null
    private var rateLimitEvent: RateLimit? = null
    private var job: Job? = null
    private var titleOverride: String? = null

    init {
        beginNewChat()
    }

    var busy by mutableStateOf(false)
        private set

    fun currentId(): String? = chatId

    fun newChat(turns: List<Turn>) {
        persist(turns)
        beginNewChat()
    }

    private fun beginNewChat() {
        chatId = ChatStore.newId()
        createdAt = System.currentTimeMillis()
        sessionId = null
        titleOverride = null
        workspace = ChatWorkspace.prepare(context, chatId)
        SettingsStore.setActiveWorkspace(context, workspace?.absolutePath.orEmpty())
        RuntimeState.setCurrentChatId(chatId)
    }

    fun currentWorkspace(): File? = workspace

    private fun usableWorkspace(path: String?): File? {
        if (path.isNullOrBlank()) return null
        val root = context.filesDir.canonicalFile
        val chats = File(root, "chats").canonicalPath + File.separator
        val legacy = File(root, "workspace").canonicalPath
        val candidate = runCatching { File(path).canonicalFile }.getOrNull() ?: return null
        return candidate.takeIf {
            it.isDirectory && (it.path == legacy ||
                it.path.startsWith(legacy + File.separator) || it.path.startsWith(chats))
        }
    }

    fun open(chat: SavedChat, turns: MutableList<Turn>) {
        persist(turns)
        chatId = chat.id
        sessionId = chat.sessionId
        titleOverride = chat.title
        createdAt = chat.createdAt
        workspace = usableWorkspace(chat.workspace) ?: ChatWorkspace.prepare(context, chat.id)
        SettingsStore.setActiveWorkspace(context, workspace?.absolutePath.orEmpty())
        RuntimeState.setCurrentChatId(chatId)
        turns.clear()
        chat.turns.forEach { saved ->
            turns.add(Turn(saved.prompt, saved.attachments).apply {
                text = saved.answer
                status = saved.status.ifBlank { "Thinking" }
                statusStartedAt = System.currentTimeMillis()
                phase = if (saved.phase == 0) 2 else saved.phase
                generated = saved.generated
            })
        }
    }

    fun deleteCurrent(turns: MutableList<Turn>) {
        chatId?.let {
            ChatStore.delete(context, it)
            ChatWorkspace.delete(context, it)
        }
        beginNewChat()
        turns.clear()
    }

    fun persist(turns: List<Turn>) {
        if (!SettingsStore.saveHistory(context)) return
        val id = chatId ?: return
        if (turns.isEmpty()) return
        val now = System.currentTimeMillis()
        if (createdAt == 0L) createdAt = now
        ChatStore.save(
            context,
            SavedChat(
                id = id,
                title = titleOverride ?: Bolix.name(
                    turns.first().q,
                    turns.lastOrNull()?.text.orEmpty(),
                ).also { titleOverride = it },
                createdAt = createdAt,
                updatedAt = now,
                sessionId = sessionId,
                model = SettingsStore.model(context),
                mode = SettingsStore.mode(context),
                turns = turns.map {
                    SavedTurn(it.q, it.text, it.status, it.phase, it.attachments, it.generated)
                },
                workspace = workspace?.absolutePath,
            ),
        )
    }

    fun send(
        prompt: String,
        attachments: List<dev.geminicli.android.Attachment>,
        turns: MutableList<Turn>,
        mode: String,
    ) {
        val text = prompt.trim()
        if (busy || text.isEmpty()) return
        if (chatId == null) beginNewChat()
        val selected = usableWorkspace(SettingsStore.activeWorkspace(context))
        val active = selected ?: workspace ?: ChatWorkspace.prepare(context, chatId)
        workspace = active
        SettingsStore.setActiveWorkspace(context, active.absolutePath)
        val turn = Turn(text, attachments)
        val cliPrompt = buildString {
            append(text)
            val files = attachments.filter { it.success }
            if (files.isNotEmpty()) {
                append("\n\nFiles already imported into the workspace:\n")
                files.forEach { append("@${it.name}\n") }
            }
        }
        val workspace = active
        val history = turns.map { it.q to it.text }
        turns.add(turn)
        busy = true
        job = scope.launch {
            val before = withContext(Dispatchers.IO) { WorkspaceFiles.snapshot(workspace) }
            try {
                var next: String? = null
                var attempts = 0
                while (true) {
                    rateLimitEvent = null
                    withContext(Dispatchers.IO) { ArtifactParser.clearWorkspace(workspace) }
                    val result = runCatching {
                        withContext(Dispatchers.IO) {
                            ChatClient(context).stream(
                                cliPrompt,
                                sessionId,
                                mode,
                                workspace.absolutePath,
                                attachments = attachments,
                                history = history,
                            ) { event ->
                                withContext(Dispatchers.Main) { applyEvent(turn, event, workspace) }
                            }
                        }
                    }
                    val failure = result.exceptionOrNull()
                    if (failure != null) {
                        val rate = RateLimitParser.parse(failure.message)
                        if (rate == null) throw failure
                        rateLimitEvent = rate
                    }
                    next = result.getOrNull()
                    val rate = rateLimitEvent
                    val maxRateRetries = if (mode == "rustbucket") 0 else 2
                    if (rate != null && rate.retryable && attempts < maxRateRetries) {
                        attempts++
                        withContext(Dispatchers.Main) {
                            turn.text = ""
                            turn.phase = 1
                            for (remaining in rate.retryAfterSeconds downTo 1) {
                                setStatus(turn, "Rate limit reached", "Retrying in ${remaining}s", 0)
                                delay(1000)
                            }
                        }
                        continue
                    }
                    if (rate != null) {
                        withContext(Dispatchers.Main) {
                            turn.text = RateLimitParser.friendly(rate)
                            setStatus(turn, "Rate limit reached", "", 0)
                            turn.phase = 2
                        }
                    }
                    break
                }
                sessionId = next ?: sessionId
                val changed = withContext(Dispatchers.IO) {
                    WorkspaceFiles.changedSince(workspace, before) +
                        ArtifactParser.parseWorkspace(workspace)
                }
                addArtifacts(turn, changed)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                withContext(Dispatchers.Main) {
                    if (turn.text.isBlank()) {
                        val rate = RateLimitParser.parse(error.message)
                        turn.text = if (rate != null) {
                            RateLimitParser.friendly(rate)
                        } else {
                            if (mode == "rustbucket") {
                                "Could not reach the Rustbucket backend: ${error.message ?: error}"
                            } else {
                                "Could not reach the CLI backend: ${error.message ?: error}"
                            }
                        }
                    }
                    turn.phase = 2
                }
            } finally {
                withContext(Dispatchers.Main) {
                    if (turn.phase != 2) turn.phase = 2
                    busy = false
                    job = null
                    persist(turns)
                }
            }
        }
    }

    fun cancel(turns: MutableList<Turn>) {
        job?.cancel()
        job = null
        busy = false
        turns.lastOrNull()?.let { turn ->
            if (turn.phase != 2) {
                turn.phase = 2
                turn.status = "Stopped"
                if (turn.text.isBlank()) turn.text = "Stopped."
            }
        }
        persist(turns)
    }

    fun retry(prompt: String, turns: MutableList<Turn>, mode: String) {
        if (busy) return
        val last = turns.lastOrNull()
        val attachments = if (last?.q == prompt) last.attachments else emptyList()
        if (last?.q == prompt) turns.removeAt(turns.lastIndex)
        send(prompt, attachments, turns, mode)
    }

    private fun addArtifacts(turn: Turn, items: List<Attachment>) {
        if (items.isEmpty()) return
        val known = turn.generated.map { it.path }.toMutableSet()
        turn.generated = turn.generated + items.filter { known.add(it.path) }
    }

    private fun applyEvent(turn: Turn, event: JSONObject, workspace: File) {
        when (event.optString("type")) {
            "message" -> {
                if (event.optString("role") == "assistant") {
                    val content = event.optString("content")
                    if (content.isNotEmpty()) {
                        turn.text += content
                        if (turn.phase == 0) turn.phase = 1
                        if (turn.status != "Writing") {
                            setStatus(turn, "Writing", "")
                        }
                    }
                }
            }
            "tool_use" -> {
                val name = event.optString("tool_name")
                if (name.isNotBlank()) {
                    val params = event.optJSONObject("parameters")
                    setStatus(turn, toolStatus(name), toolDetail(name, params))
                }
            }
            "tool_result" -> {
                val output = listOf("output", "result", "content")
                    .mapNotNull { key -> event.opt(key)?.takeUnless { it == JSONObject.NULL } }
                    .firstOrNull()
                val artifacts = ArtifactParser.parseArtifacts(
                    event.optJSONArray("artifacts"),
                    workspace,
                ) + ArtifactParser.strings(output)
                    .flatMap { ArtifactParser.parse(it, workspace) } +
                    ArtifactParser.parseWorkspace(workspace)
                if (artifacts.isNotEmpty()) {
                    addArtifacts(turn, artifacts)
                    setStatus(turn, "Showing result", "", holdMs = 900)
                } else {
                    setStatus(turn, "Processing result", "", holdMs = 1200)
                }
            }
            "notice" -> {
                val message = event.optString("message")
                if (message.isNotBlank()) setStatus(turn, message, "", holdMs = 1800)
            }
            "error" -> {
                val message = event.optString("message")
                val rate = RateLimitParser.parse(message)
                if (rate != null) {
                    rateLimitEvent = rate
                    turn.text = RateLimitParser.friendly(rate)
                    setStatus(turn, "Rate limit reached", "", holdMs = 0)
                } else {
                    if (message.isNotBlank()) {
                        if (turn.text.isNotBlank()) turn.text += "\n"
                        turn.text += message
                    }
                    setStatus(turn, "Stopped", "", holdMs = 0)
                }
                turn.phase = 2
            }
            "done" -> {
                if (turn.phase != 2 && turn.text.isBlank()) {
                    turn.text = "The CLI finished without a response."
                    setStatus(turn, "Stopped", "", holdMs = 0)
                    turn.phase = 2
                }
            }
            "result" -> {
                if (event.optString("status") == "error") {
                    val message = event.optJSONObject("error")?.optString("message").orEmpty()
                    val rate = RateLimitParser.parse(message)
                    if (rate != null) {
                        rateLimitEvent = rate
                        turn.text = RateLimitParser.friendly(rate)
                        setStatus(turn, "Rate limit reached", "")
                    } else if (message.isNotBlank() && !turn.text.contains(message)) {
                        if (turn.text.isNotBlank()) turn.text += "\n"
                        turn.text += message
                        setStatus(turn, "Done", "")
                    }
                } else {
                    setStatus(turn, "Done", "")
                }
                turn.phase = 2
            }
        }
    }

    private fun setStatus(turn: Turn, label: String, detail: String, holdMs: Long = 0L) {
        statusToken++
        val token = statusToken
        turn.status = label
        turn.statusDetail = detail
        turn.statusStartedAt = System.currentTimeMillis()
        if (holdMs > 0L) {
            scope.launch {
                delay(holdMs)
                if (token != statusToken || turn.phase >= 2) return@launch
                val next = if (turn.text.isBlank()) "Thinking" else "Writing"
                turn.status = next
                turn.statusDetail = ""
                turn.statusStartedAt = System.currentTimeMillis()
            }
        }
    }

    private fun toolStatus(name: String): String {
        val normalized = name.lowercase()
        return when {
            normalized.contains("shell") || normalized.contains("command") -> "Running a command"
            normalized.contains("read_file") || normalized.contains("read_many") -> "Reading files"
            normalized.contains("list_files") -> "Listing files"
            normalized.contains("show_file") -> "Showing a file"
            normalized.contains("rustbucket") -> "Running Rustbucket"
            normalized.contains("update_task") -> "Updating the task"
            normalized.contains("grep") || normalized.contains("ripgrep") -> "Searching code"
            normalized.contains("glob") -> "Finding files"
            normalized.contains("edit") || normalized.contains("write") -> "Editing code"
            normalized.contains("web_search") -> "Searching the web"
            normalized.contains("web_fetch") -> "Fetching a page"
            normalized.contains("ask_user") -> "Waiting for your answer"
            normalized.contains("agent") -> "Delegating to a subagent"
            normalized.contains("activate_skill") -> "Loading a skill"
            normalized.contains("todo") -> "Updating the plan"
            normalized.contains("plan_mode") -> "Switching mode"
            normalized.contains("complete_task") -> "Finishing"
            else -> "Using ${name.replace('_', ' ')}"
        }
    }

    private fun toolDetail(name: String, params: JSONObject?): String {
        val key = when {
            name.contains("shell", true) || name.contains("command", true) -> "command"
            name.contains("read", true) || name.contains("edit", true) ||
                name.contains("write", true) || name.contains("show_file", true) -> "path"
            name.contains("grep", true) || name.contains("glob", true) -> "pattern"
            name.contains("web_search", true) -> "query"
            else -> ""
        }
        val value = if (key.isNotEmpty()) {
            params?.optString(key).orEmpty().ifBlank { params?.optString("file_path").orEmpty() }
        } else ""
        return value.replace('\n', ' ').take(140)
    }
}
