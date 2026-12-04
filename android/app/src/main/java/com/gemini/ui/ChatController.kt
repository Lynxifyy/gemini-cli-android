package com.gemini.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.geminicli.android.ChatClient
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

    var busy by mutableStateOf(false)
        private set

    fun reset() {
        sessionId = null
    }

    fun send(prompt: String, turns: MutableList<Turn>) {
        if (busy) return
        val turn = Turn(prompt)
        turns.add(turn)
        busy = true
        scope.launch {
            try {
                val next = withContext(Dispatchers.IO) {
                    ChatClient(context).stream(prompt, sessionId) { event ->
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
                }
            }
        }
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
