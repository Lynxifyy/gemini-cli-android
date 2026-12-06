package dev.geminicli.android

import android.content.Context
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

data class RepositoryOption(
    val fullName: String,
    val private: Boolean,
    val defaultBranch: String,
    val updatedAt: String,
)

/** Downloads a GitHub repository into an isolated workspace for chat. */
object RepositoryWorkspace {
    private val validName = Regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")

    fun openPicker(context: Context, token: String) {
        RuntimeState.openRepositoryPicker()
        thread(name = "github-repos") {
            val fresh = GithubStore.token(context).ifBlank { token }
            list(fresh)
                .onSuccess { RuntimeState.updateRepositories(it) }
                .onFailure { RuntimeState.updateRepositoryError(it.message ?: "Could not load repositories") }
        }
    }

    fun list(token: String): Result<List<RepositoryOption>> = runCatching {
        val repos = GithubStore.requestArray(token, "/user/repos?per_page=100&sort=updated")
        buildList {
            for (index in 0 until repos.length()) {
                val item = repos.optJSONObject(index) ?: continue
                val full = item.optString("full_name")
                if (full.isBlank()) continue
                add(
                    RepositoryOption(
                        fullName = full,
                        private = item.optBoolean("private"),
                        defaultBranch = item.optString("default_branch", "main"),
                        updatedAt = item.optString("updated_at"),
                    ),
                )
            }
        }
    }

    fun prepare(
        context: Context,
        fullName: String,
        token: String,
        onProgress: (String) -> Unit,
        onDone: (Result<File>) -> Unit,
    ) {
        thread(name = "github-clone") {
            val result = runCatching {
                require(validName.matches(fullName)) { "Invalid repository name" }
                val fresh = GithubStore.token(context).ifBlank { token }
                val active = SettingsStore.activeWorkspace(context)
                val target = if (active.isNotBlank()) {
                    File(active, "repo").canonicalFile
                } else {
                    targetFor(reposRoot(context), fullName)
                }
                val parent = target.parentFile ?: throw IllegalStateException("Unsafe repository path")
                parent.mkdirs()
                val incoming = File(parent, ".incoming-${System.nanoTime()}")
                incoming.deleteRecursively()
                incoming.mkdirs()
                onProgress("Downloading $fullName")
                val zip = File(context.cacheDir, "repo-${System.nanoTime()}.zip")
                try {
                    download(fullName, fresh, zip)
                    onProgress("Extracting safely")
                    unzip(zip, incoming)
                    if (target.exists()) {
                        val old = File(parent, ".old-${System.nanoTime()}")
                        if (!target.renameTo(old)) target.deleteRecursively()
                        if (!incoming.renameTo(target)) {
                            old.deleteRecursively()
                            throw IllegalStateException("Could not activate the repository workspace")
                        }
                        old.deleteRecursively()
                    } else if (!incoming.renameTo(target)) {
                        throw IllegalStateException("Could not activate the repository workspace")
                    }
                    SettingsStore.setActiveWorkspace(context, target.absolutePath)
                    GithubStore.setRepository(context, fullName)
                    target
                } finally {
                    zip.delete()
                    incoming.deleteRecursively()
                }
            }
            onDone(result)
        }
    }

    private fun reposRoot(context: Context): File {
        val root = File(context.filesDir, "workspace/repos").canonicalFile
        root.mkdirs()
        return root
    }

    private fun targetFor(root: File, fullName: String): File {
        val target = File(root, fullName.replace('/', '_')).canonicalFile
        if (!target.path.startsWith(root.path + File.separator)) {
            throw IllegalStateException("Unsafe repository path")
        }
        return target
    }

    private fun download(fullName: String, token: String, target: File) {
        val encoded = fullName.split('/').joinToString("/") { java.net.URLEncoder.encode(it, "UTF-8") }
        val connection = URL("https://api.github.com/repos/$encoded/zipball")
            .openConnection() as HttpURLConnection
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Accept", "application/vnd.github+json")
        connection.setRequestProperty("User-Agent", "GeminiCLI-Android")
        connection.connectTimeout = 20000
        connection.readTimeout = 120000
        if (connection.responseCode !in 200..299) {
            throw IllegalStateException("GitHub download failed (${connection.responseCode})")
        }
        connection.inputStream.use { input ->
            BufferedInputStream(input).use { source ->
                FileOutputStream(target).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val read = source.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > 600L * 1024 * 1024) {
                            throw IllegalStateException("Repository is too large")
                        }
                        output.write(buffer, 0, read)
                    }
                }
            }
        }
    }

    internal fun unzip(zip: File, target: File) {
        val root = target.canonicalFile
        var total = 0L
        ZipInputStream(BufferedInputStream(zip.inputStream())).use { input ->
            var entry = input.nextEntry
            while (entry != null) {
                val normalized = entry.name.replace('\\', '/').trimStart('/')
                val parts = normalized.split('/').filter { it.isNotBlank() }
                if (entry.name.startsWith("/") || entry.name.contains("..")) {
                    throw IllegalStateException("Unsafe repository path: ${entry.name}")
                }
                // GitHub zipballs wrap everything in one repo-hash directory.
                val relative = if (parts.size > 1) parts.drop(1) else parts
                if (relative.isNotEmpty()) {
                    val output = File(root, relative.joinToString("/")).canonicalFile
                    if (!output.path.startsWith(root.path + File.separator)) {
                        throw IllegalStateException("Unsafe repository path: ${entry.name}")
                    }
                    if (entry.isDirectory) {
                        output.mkdirs()
                    } else {
                        output.parentFile?.mkdirs()
                        FileOutputStream(output).use { out ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                val read = input.read(buffer)
                                if (read < 0) break
                                total += read
                                if (total > 600L * 1024 * 1024) {
                                    throw IllegalStateException("Repository is too large")
                                }
                                out.write(buffer, 0, read)
                            }
                        }
                    }
                }
                input.closeEntry()
                entry = input.nextEntry
            }
        }
    }
}
