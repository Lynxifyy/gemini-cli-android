package com.gemini.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.geminicli.android.ChatClient
import dev.geminicli.android.ChatStore
import dev.geminicli.android.SavedChat
import dev.geminicli.android.SavedTurn
import dev.geminicli.android.SettingsStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

class ChatController(
    private val context: Context,
    private val scope: CoroutineScope,
) {
    private var sessionId: String? = null
    private var chatId: String? = null
    private var createdAt: Long = 0L

    var busy by mutableStateOf(false)
        private set

    fun currentId(): String? = chatId

    fun newChat(turns: List<Turn>) {
        persist(turns)
        chatId = null
        sessionId = null
        createdAt = 0L
    }

    fun open(chat: SavedChat, turns: MutableList<Turn>) {
        persist(turns)
        chatId = chat.id
        sessionId = chat.sessionId
        createdAt = chat.createdAt
        turns.clear()
        chat.turns.forEach { saved ->
            turns.add(Turn(saved.prompt).apply {
                text = saved.answer
                status = saved.status.ifBlank { "Thinking" }
                phase = if (saved.phase == 0) 2 else saved.phase
            })
        }
    }

    fun deleteCurrent(turns: MutableList<Turn>) {
        chatId?.let { ChatStore.delete(context, it) }
        chatId = null
        sessionId = null
        createdAt = 0L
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
                title = turns.first().q.trim().replace('\n', ' ').take(80),
                createdAt = createdAt,
                updatedAt = now,
                sessionId = sessionId,
                model = SettingsStore.model(context),
                mode = SettingsStore.mode(context),
                turns = turns.map {
                    SavedTurn(it.q, it.text, it.status, it.phase)
                },
            ),
        )
    }

    fun send(prompt: String, turns: MutableList<Turn>, mode: String) {
        val text = prompt.trim()
        if (busy || text.isEmpty()) return
        if (chatId == null) {
            chatId = ChatStore.newId()
            createdAt = System.currentTimeMillis()
        }
        val turn = Turn(text)
        turns.add(turn)
        busy = true
        scope.launch {
            try {
                val next = withContext(Dispatchers.IO) {
                    ChatClient(context).stream(text, sessionId, mode) { event ->
                        withContext(Dispatchers.Main) { applyEvent(turn, event) }
                    }
                }
                sessionId = next ?: sessionId
            } catch (error: Exception) {
                withContext(Dispatchers.Main) {
                    if (turn.text.isBlank()) {
                        turn.text = "Could not reach the CLI backend: ${error.message ?: error}"
                    }
                    turn.phase = 2
                }
            } finally {
                withContext(Dispatchers.Main) {
                    if (turn.phase != 2) turn.phase = 2
                    busy = false
                    persist(turns)
                }
            }
        }
    }

    fun retry(prompt: String, turns: MutableList<Turn>, mode: String) {
        if (busy) return
        if (turns.isNotEmpty() && turns.last().q == prompt) {
            turns.removeAt(turns.lastIndex)
        }
        send(prompt, turns, mode)
    }

    private fun applyEvent(turn: Turn, event: JSONObject) {
        when (event.optString("type")) {
            "message" -> {
                if (event.optString("role") == "assistant") {
                    val content = event.optString("content")
                    if (content.isNotEmpty()) {
                        turn.text += content
                        if (turn.phase == 0) turn.phase = 1
                    }
                }
            }
            "tool_use" -> {
                val name = event.optString("tool_name")
                if (name.isNotBlank()) turn.status = "Using $name"
            }
            "tool_result" -> turn.status = "Thinking"
            "error" -> {
                val message = event.optString("message")
                if (message.isNotBlank()) {
                    if (turn.text.isNotBlank()) turn.text += "\n"
                    turn.text += message
                }
                turn.phase = 2
            }
            "result" -> {
                if (event.optString("status") == "error") {
                    val message = event.optJSONObject("error")?.optString("message").orEmpty()
                    if (message.isNotBlank() && !turn.text.contains(message)) {
                        if (turn.text.isNotBlank()) turn.text += "\n"
                        turn.text += message
                    }
                }
                turn.phase = 2
            }
        }
    }
}
