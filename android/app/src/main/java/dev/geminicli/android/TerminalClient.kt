package dev.geminicli.android

import android.content.Context
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

data class TerminalResult(val ok: Boolean, val code: Int, val stdout: String, val stderr: String)

/** Runs one shell command in the active workspace through the local runtime. */
class TerminalClient(private val context: Context) {
    suspend fun run(command: String): TerminalResult {
        val port = RuntimeState.port
        val token = RuntimeState.token
        if (port <= 0) throw IllegalStateException("The terminal runtime is not ready.")
        val connection = (URL("http://127.0.0.1:$port/tool/shell?token=$token")
            .openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 125_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
        }
        val payload = JSONObject().apply {
            put("command", command)
            SettingsStore.activeWorkspace(context).takeIf { it.isNotBlank() }
                ?.let { put("cwd", it) }
        }
        OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use {
            it.write(payload.toString())
        }
        val status = connection.responseCode
        val body = if (status in 200..299) {
            connection.inputStream.bufferedReader().use { it.readText() }
        } else {
            connection.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
        }
        connection.disconnect()
        if (status !in 200..299) {
            throw IllegalStateException("Terminal HTTP $status: $body")
        }
        val json = JSONObject(body)
        return TerminalResult(
            ok = json.optBoolean("ok"),
            code = json.optInt("code", -1),
            stdout = json.optString("stdout"),
            stderr = json.optString("stderr"),
        )
    }
}
