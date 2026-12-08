package dev.geminicli.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/** Streams one headless CLI turn from the loopback backend. */
class ChatClient(private val context: Context) {
    suspend fun stream(
        prompt: String,
        sessionId: String?,
        mode: String = "chat",
        workspace: String? = null,
        attachments: List<Attachment> = emptyList(),
        history: List<Pair<String, String>> = emptyList(),
        onEvent: suspend (JSONObject) -> Unit,
    ): String? {
        val port = RuntimeState.port
        val token = RuntimeState.token
        if (port <= 0) throw IllegalStateException("The CLI runtime is not ready.")

        var connection: HttpURLConnection? = null
        try {
            connection = (URL("http://127.0.0.1:$port/chat?token=$token")
                .openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 2_700_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "text/event-stream")
            }

            val payload = JSONObject().apply {
                put("prompt", prompt)
                if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
                put("apiKey", SettingsStore.apiKey(context))
                put("model", SettingsStore.model(context))
                put("approvalMode", SettingsStore.approvalMode(context))
                put(
                    "mode",
                    when (mode) {
                        "task" -> "task"
                        "rustbucket" -> "rustbucket"
                        else -> "chat"
                    },
                )
                workspace?.takeIf { it.isNotBlank() }
                    ?.let { put("workspace", it) }
                    ?: SettingsStore.activeWorkspace(context).takeIf { it.isNotBlank() }
                        ?.let { put("workspace", it) }
                if (attachments.isNotEmpty()) {
                    put("attachments", JSONArray().apply {
                        attachments.forEach { put(it.toJson()) }
                    })
                }
                if (history.isNotEmpty()) {
                    put("history", JSONArray().apply {
                        history.forEach { (prompt, answer) ->
                            put(JSONObject().put("prompt", prompt).put("answer", answer))
                        }
                    })
                }
                GithubStore.token(context).takeIf { it.isNotBlank() }
                    ?.let { put("githubToken", it) }
                put("localFirst", SettingsStore.rustbucketLocalFirst(context))
                put("useModel", SettingsStore.rustbucketUseModel(context))
                put("localModelUrl", SettingsStore.rustbucketLocalModelUrl(context))
                put("subagents", SettingsStore.rustbucketSubagents(context))
            }
            OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use {
                it.write(payload.toString())
            }

            if (connection.responseCode !in 200..299) {
                val error = connection.errorStream?.bufferedReader()?.use { it.readText() }
                    .orEmpty()
                throw IllegalStateException("HTTP ${connection.responseCode}: $error")
            }

            var nextSession = sessionId
            BufferedReader(InputStreamReader(connection.inputStream, Charsets.UTF_8)).use { reader ->
                val data = StringBuilder()
                suspend fun dispatch() {
                    if (data.isEmpty()) return
                    val event = runCatching { JSONObject(data.toString()) }.getOrNull()
                    if (event != null) {
                        if (event.optString("type") == "init") {
                            val id = event.optString("session_id")
                            if (id.isNotBlank()) nextSession = id
                        }
                        onEvent(event)
                    }
                    data.setLength(0)
                }
                while (true) {
                    val line = reader.readLine()
                    if (line == null) {
                        dispatch()
                        break
                    }
                    when {
                        line.startsWith("data:") -> data.append(line.substringAfter(':').trim())
                        line.isEmpty() -> dispatch()
                    }
                }
            }
            return nextSession
        } finally {
            connection?.disconnect()
        }
    }

    /** Imports a GitHub-hosted Agent Skill into the active workspace. */
    suspend fun importSkill(url: String): JSONObject {
        val port = RuntimeState.port
        val token = RuntimeState.token
        if (port <= 0) throw IllegalStateException("The CLI runtime is not ready.")
        val connection = (URL("http://127.0.0.1:$port/skills/import?token=$token")
            .openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 30_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        val payload = JSONObject().put("url", url.trim())
        OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use {
            it.write(payload.toString())
        }
        val code = connection.responseCode
        val body = try {
            (if (code in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
        } finally {
            connection.disconnect()
        }
        if (code !in 200..299) {
            val message = runCatching { JSONObject(body).optString("error") }.getOrNull().orEmpty()
            throw IllegalStateException(if (message.isBlank()) "HTTP $code: $body" else message)
        }
        return runCatching { JSONObject(body) }.getOrElse {
            throw IllegalStateException("HTTP $code: $body")
        }
    }
}
