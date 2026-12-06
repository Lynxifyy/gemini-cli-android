package dev.geminicli.android

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Each chat owns a private directory so repositories and generated files do not leak between chats. */
object ChatWorkspace {
    private val unsafe = Regex("[^A-Za-z0-9_.-]")

    private fun folder(chatId: String?): String {
        val id = chatId?.takeIf { it.isNotBlank() }?.replace(unsafe, "_") ?: "default"
        return if (id == "." || id == "..") "default" else id
    }

    fun root(context: Context, chatId: String?): File {
        val root = File(context.filesDir, "chats/${folder(chatId)}/workspace").canonicalFile
        if (!root.isDirectory && !root.mkdirs()) {
            throw IOException("Could not create chat workspace")
        }
        return root
    }

    fun prepare(context: Context, chatId: String?): File {
        val root = root(context, chatId)
        val guide = File(root, "GEMINI.md")
        if (!guide.isFile) {
            runCatching {
                context.assets.open("tools/agent-guide.md").use { input ->
                    FileOutputStream(guide).use { output -> input.copyTo(output) }
                }
            }
        }
        return root
    }

    fun delete(context: Context, chatId: String) {
        runCatching {
            File(context.filesDir, "chats/${folder(chatId)}").deleteRecursively()
        }
    }

    fun clear(context: Context) {
        runCatching { File(context.filesDir, "chats").deleteRecursively() }
    }
}
