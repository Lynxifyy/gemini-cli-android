package dev.geminicli.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class AgentQuestion(
    val id: String,
    val question: String,
    val answers: List<String>,
)

/** File bridge for the ask_question tool, which blocks until the UI answers. */
object AgentQuestionStore {
    private fun dir(context: Context): File {
        val workspace = SettingsStore.activeWorkspace(context).takeIf { it.isNotBlank() }
            ?.let(::File) ?: File(context.filesDir, "workspace")
        return File(workspace, ".gemini")
    }

    fun questionFile(context: Context) = File(dir(context), "question.json")

    fun load(context: Context): AgentQuestion? {
        val file = questionFile(context)
        if (!file.isFile) return null
        return runCatching {
            val json = JSONObject(file.readText())
            val answers = ArrayList<String>()
            val array = json.optJSONArray("answers") ?: JSONArray()
            for (index in 0 until array.length()) {
                val value = array.optString(index)
                if (value.isNotBlank()) answers.add(value)
            }
            val id = json.optString("id")
            val question = json.optString("question")
            if (id.isBlank() || question.isBlank()) null
            else AgentQuestion(id, question, answers)
        }.getOrNull()
    }

    fun answer(context: Context, question: AgentQuestion, answer: String) {
        val file = File(dir(context), "answer.json")
        file.parentFile?.mkdirs()
        file.writeText(JSONObject().apply {
            put("id", question.id)
            put("answer", answer)
        }.toString())
        questionFile(context).delete()
    }

    fun clear(context: Context) {
        questionFile(context).delete()
        File(dir(context), "answer.json").delete()
    }
}
