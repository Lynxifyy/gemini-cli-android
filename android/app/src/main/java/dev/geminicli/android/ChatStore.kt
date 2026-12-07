package dev.geminicli.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class SavedTurn(
    val prompt: String,
    val answer: String,
    val status: String,
    val phase: Int,
    val attachments: List<Attachment> = emptyList(),
    val generated: List<Attachment> = emptyList(),
)

data class SavedChat(
    val id: String,
    val title: String,
    val createdAt: Long,
    val updatedAt: Long,
    val sessionId: String?,
    val model: String,
    val mode: String,
    val turns: List<SavedTurn>,
    val workspace: String? = null,
) {
    val preview: String
        get() {
            val answer = turns.lastOrNull()?.answer.orEmpty().trim()
            return (if (answer.isNotEmpty()) answer else turns.firstOrNull()?.prompt.orEmpty())
                .replace('\n', ' ')
                .take(140)
        }
}

/** Local-only chat history. No account, no server, no fake entries. */
object ChatStore {
    private const val PREFS = "gemini_chats"
    private const val KEY = "chats"
    private const val MAX_CHATS = 50

    fun load(context: Context): List<SavedChat> {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            val chats = ArrayList<SavedChat>(array.length())
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                chats.add(fromJson(item))
            }
            chats.sortedByDescending { it.updatedAt }
        }.getOrDefault(emptyList())
    }

    fun save(context: Context, chat: SavedChat) {
        if (chat.turns.isEmpty()) return
        val chats = load(context).toMutableList()
        val previous = chats.firstOrNull { it.id == chat.id }
        chats.removeAll { it.id == chat.id }
        chats.add(0, chat.copy(createdAt = previous?.createdAt ?: chat.createdAt))
        write(context, chats.take(MAX_CHATS))
        ChatBackup.schedule(context)
    }

    fun delete(context: Context, id: String) {
        val chats = load(context).filterNot { it.id == id }
        write(context, chats)
        ChatBackup.schedule(context)
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply()
        ChatBackup.schedule(context)
    }

    fun search(context: Context, query: String): List<SavedChat> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return load(context)
        return load(context).filter { chat ->
            chat.title.lowercase().contains(needle) ||
                chat.turns.any {
                    it.prompt.lowercase().contains(needle) ||
                        it.answer.lowercase().contains(needle)
                }
        }
    }

    fun export(context: Context): String {
        val array = JSONArray()
        load(context).forEach { array.put(toJson(it)) }
        return array.toString(2)
    }

    /** Merges chats downloaded from the signed-in Google account. */
    fun mergeRemote(context: Context, raw: String): Int {
        val remote = runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { index ->
                array.optJSONObject(index)?.let(::fromJson)
            }
        }.getOrDefault(emptyList())
        if (remote.isEmpty()) return 0
        val merged = LinkedHashMap<String, SavedChat>()
        load(context).forEach { merged[it.id] = it }
        remote.forEach { incoming ->
            val current = merged[incoming.id]
            if (current == null || incoming.updatedAt >= current.updatedAt) {
                merged[incoming.id] = incoming
            }
        }
        write(context, merged.values.sortedByDescending { it.updatedAt }.take(MAX_CHATS))
        ChatBackup.schedule(context)
        return remote.size
    }

    fun newId(): String = UUID.randomUUID().toString()

    private fun write(context: Context, chats: List<SavedChat>) {
        val array = JSONArray()
        chats.forEach { array.put(toJson(it)) }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY, array.toString())
            .apply()
    }

    private fun toJson(chat: SavedChat): JSONObject = JSONObject().apply {
        put("id", chat.id)
        put("title", chat.title)
        put("createdAt", chat.createdAt)
        put("updatedAt", chat.updatedAt)
        put("sessionId", chat.sessionId ?: "")
        put("model", chat.model)
        put("mode", chat.mode)
        put("workspace", chat.workspace ?: "")
        val turns = JSONArray()
        chat.turns.forEach { turn ->
            turns.put(JSONObject().apply {
                put("prompt", turn.prompt)
                put("answer", turn.answer)
                put("status", turn.status)
                put("phase", turn.phase)
                val attachments = JSONArray()
                turn.attachments.forEach { attachments.put(it.toJson()) }
                put("attachments", attachments)
                val generated = JSONArray()
                turn.generated.forEach { generated.put(it.toJson()) }
                put("generated", generated)
            })
        }
        put("turns", turns)
    }

    private fun fromJson(item: JSONObject): SavedChat {
        val turns = ArrayList<SavedTurn>()
        val array = item.optJSONArray("turns") ?: JSONArray()
        for (index in 0 until array.length()) {
            val turn = array.optJSONObject(index) ?: continue
            val attachments = ArrayList<Attachment>()
            val attachmentArray = turn.optJSONArray("attachments") ?: JSONArray()
            for (attachmentIndex in 0 until attachmentArray.length()) {
                Attachment.fromJson(attachmentArray.optJSONObject(attachmentIndex))
                    ?.let(attachments::add)
            }
            val generated = ArrayList<Attachment>()
            val generatedArray = turn.optJSONArray("generated") ?: JSONArray()
            for (generatedIndex in 0 until generatedArray.length()) {
                Attachment.fromJson(generatedArray.optJSONObject(generatedIndex))
                    ?.let(generated::add)
            }
            turns.add(
                SavedTurn(
                    prompt = turn.optString("prompt"),
                    answer = turn.optString("answer"),
                    status = turn.optString("status"),
                    phase = turn.optInt("phase", 2),
                    attachments = attachments,
                    generated = generated,
                ),
            )
        }
        return SavedChat(
            id = item.optString("id").ifBlank { newId() },
            title = item.optString("title").ifBlank { "Untitled chat" },
            createdAt = item.optLong("createdAt"),
            updatedAt = item.optLong("updatedAt"),
            sessionId = item.optString("sessionId").takeIf { it.isNotBlank() },
            model = item.optString("model").ifBlank { SettingsStore.DEFAULT_MODEL },
            mode = item.optString("mode")
                .takeIf { it == "task" || it == "rustbucket" }
                ?: "chat",
            turns = turns,
            workspace = item.optString("workspace").takeIf { it.isNotBlank() },
        )
    }
}
