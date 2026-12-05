package dev.geminicli.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class AgentTask(
    val id: String,
    val name: String,
    val description: String,
    val progress: Int,
    val status: String,
)

/** Reads the task list maintained by the bundled tasklist tool. */
object AgentTaskStore {
    private fun workspace(context: Context): File =
        SettingsStore.activeWorkspace(context).takeIf { it.isNotBlank() }?.let(::File)
            ?: File(context.filesDir, "workspace")

    fun file(context: Context): File = File(File(workspace(context), ".gemini"), "tasks.json")

    fun load(context: Context): List<AgentTask> {
        val file = file(context)
        if (!file.isFile) return emptyList()
        return runCatching {
            val root = JSONObject(file.readText())
            val array = root.optJSONArray("tasks") ?: JSONArray()
            (0 until array.length()).mapNotNull { index ->
                val item = array.optJSONObject(index) ?: return@mapNotNull null
                AgentTask(
                    id = item.optString("id"),
                    name = item.optString("name"),
                    description = item.optString("description"),
                    progress = item.optInt("progress").coerceIn(0, 100),
                    status = item.optString("status", "running"),
                )
            }
        }.getOrDefault(emptyList())
    }

    fun clear(context: Context) {
        file(context).delete()
    }
}
