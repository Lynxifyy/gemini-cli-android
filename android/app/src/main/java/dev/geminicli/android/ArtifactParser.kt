package dev.geminicli.android

import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Parses artifact markers printed by the show_file and show_image shell tools. */
object ArtifactParser {
    const val MARKER = "__GEMINI_ARTIFACT__"

    fun parseWorkspace(workspace: File): List<Attachment> {
        val root = runCatching { workspace.canonicalFile }.getOrNull() ?: return emptyList()
        val log = File(root, ".gemini/artifacts.jsonl")
        if (!log.isFile) return emptyList()
        return runCatching {
            log.useLines { lines ->
                lines.mapNotNull { line ->
                    runCatching { JSONObject(line) }.getOrNull()?.let { attachment(it, root) }
                }.toList()
            }
        }.getOrDefault(emptyList())
    }

    fun clearWorkspace(workspace: File) {
        runCatching { File(workspace, ".gemini/artifacts.jsonl").delete() }
    }

    fun parseArtifacts(value: JSONArray?, workspace: File): List<Attachment> {
        if (value == null || value.length() == 0) return emptyList()
        val root = runCatching { workspace.canonicalFile }.getOrNull() ?: return emptyList()
        return (0 until value.length()).mapNotNull { index ->
            attachment(value.optJSONObject(index) ?: return@mapNotNull null, root)
        }
    }

    fun parse(output: String?, workspace: File): List<Attachment> {
        if (output.isNullOrBlank() || !output.contains(MARKER)) return emptyList()
        val root = runCatching { workspace.canonicalFile }.getOrNull() ?: return emptyList()
        val result = ArrayList<Attachment>()
        var index = output.indexOf(MARKER)
        while (index >= 0) {
            val start = output.indexOf('{', index + MARKER.length)
            if (start < 0) break
            val end = output.indexOf('}', start)
            if (end < 0) break
            val json = runCatching { JSONObject(output.substring(start, end + 1)) }.getOrNull()
            if (json != null) attachment(json, root)?.let(result::add)
            index = output.indexOf(MARKER, end + 1)
        }
        return result
    }

    /** Tool results may arrive as a plain string or nested JSON. */
    fun strings(value: Any?): List<String> = when (value) {
        null, JSONObject.NULL -> emptyList()
        is String -> listOf(value)
        is JSONObject -> value.keys().asSequence().flatMap { strings(value.opt(it)) }.toList()
        is JSONArray -> (0 until value.length()).flatMap { strings(value.opt(it)) }
        else -> listOf(value.toString())
    }

    private fun attachment(json: JSONObject, root: File): Attachment? {
        val raw = json.optString("path")
        if (raw.isBlank()) return null
        val file = runCatching {
            val candidate = File(raw).let { if (it.isAbsolute) it else File(root, raw) }.canonicalFile
            if (candidate != root && !candidate.path.startsWith(root.path + File.separator)) return null
            candidate
        }.getOrNull() ?: return null
        if (!file.isFile) return null
        val kind = json.optString("kind", "file").lowercase().let {
            if (it == "image" || it == "video") it else "file"
        }
        val name = json.optString("name").ifBlank {
            runCatching { file.relativeTo(root).path }.getOrDefault(file.name)
        }
        return Attachment(
            name = name,
            path = file.absolutePath,
            size = file.length(),
            success = true,
            isImage = kind == "image",
            display = kind,
        )
    }
}
