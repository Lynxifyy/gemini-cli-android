package dev.geminicli.android

import android.content.Context
import android.graphics.BitmapFactory
import java.io.File

/** Snapshot and diff helper for files produced by an agent turn. */
object WorkspaceFiles {
    private val skippedDirs = setOf(
        ".git", ".gemini", "node_modules", "build", ".gradle", "target", ".idea",
    )

    fun root(context: Context): File =
        SettingsStore.activeWorkspace(context).takeIf { it.isNotBlank() }?.let(::File)
            ?: File(context.filesDir, "workspace")

    fun snapshot(root: File): Map<String, Long> {
        if (!root.isDirectory) return emptyMap()
        val out = HashMap<String, Long>()
        root.walkTopDown()
            .onEnter { it == root || it.name !in skippedDirs }
            .filter { it.isFile }
            .forEach { file ->
                out[file.absolutePath] = file.lastModified() * 31 + file.length()
            }
        return out
    }

    fun changedSince(root: File, before: Map<String, Long>): List<Attachment> {
        if (!root.isDirectory) return emptyList()
        return root.walkTopDown()
            .onEnter { it == root || it.name !in skippedDirs }
            .filter { it.isFile && it.length() > 0 }
            .filter { before[it.absolutePath] != it.lastModified() * 31 + it.length() }
            .sortedByDescending { it.lastModified() }
            .take(16)
            .map { file ->
                val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(file.absolutePath, options)
                val image = options.outWidth > 0 && options.outHeight > 0
                Attachment(
                    name = file.relativeTo(root).path,
                    path = file.absolutePath,
                    size = file.length(),
                    success = true,
                    isImage = image,
                    width = options.outWidth,
                    height = options.outHeight,
                    display = if (image) "image" else "file",
                )
            }
            .toList()
    }
}
