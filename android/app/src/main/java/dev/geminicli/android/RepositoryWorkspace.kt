package dev.geminicli.android

import android.app.Activity
import android.app.AlertDialog
import android.widget.Toast
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/** Downloads a GitHub repository into an isolated workspace for chat. */
object RepositoryWorkspace {
    fun pickAndPrepare(activity: Activity) {
        val token = GithubStore.token(activity)
        if (token.isBlank()) {
            Toast.makeText(activity, "Connect GitHub first", Toast.LENGTH_SHORT).show()
            return
        }
        thread(name = "github-repos") {
            try {
                val repos = GithubStore.requestArray(
                    token,
                    "/user/repos?per_page=100&sort=updated",
                )
                val names = ArrayList<String>()
                val labels = ArrayList<String>()
                for (index in 0 until repos.length()) {
                    val item = repos.optJSONObject(index) ?: continue
                    val full = item.optString("full_name")
                    if (full.isBlank()) continue
                    names.add(full)
                    labels.add("$full${if (item.optBoolean("private")) "  · private" else ""}")
                }
                activity.runOnUiThread {
                    if (names.isEmpty()) {
                        Toast.makeText(activity, "No GitHub repositories found", Toast.LENGTH_SHORT).show()
                        return@runOnUiThread
                    }
                    AlertDialog.Builder(activity)
                        .setTitle("Connect a repository")
                        .setItems(labels.toTypedArray()) { _, which ->
                            prepare(activity, names[which], token)
                        }
                        .setNegativeButton("Cancel", null)
                        .show()
                }
            } catch (error: Exception) {
                activity.runOnUiThread {
                    Toast.makeText(activity, error.message ?: "Could not load repositories", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun prepare(activity: Activity, fullName: String, token: String) {
        Toast.makeText(activity, "Downloading $fullName…", Toast.LENGTH_SHORT).show()
        thread(name = "github-clone") {
            try {
                val target = File(
                    File(activity.filesDir, "workspace/repos"),
                    fullName.replace('/', '_'),
                )
                if (target.exists()) target.deleteRecursively()
                target.mkdirs()
                val zip = File(activity.cacheDir, "repo.zip")
                download(fullName, token, zip)
                unzip(zip, target)
                zip.delete()
                SettingsStore.setActiveWorkspace(activity, target.absolutePath)
                GithubStore.setRepository(activity, fullName)
                activity.runOnUiThread {
                    Toast.makeText(activity, "Repository workspace ready", Toast.LENGTH_SHORT).show()
                }
            } catch (error: Exception) {
                activity.runOnUiThread {
                    Toast.makeText(activity, error.message ?: "Repository download failed", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun download(fullName: String, token: String, target: File) {
        val connection = URL("https://api.github.com/repos/$fullName/zipball")
            .openConnection() as HttpURLConnection
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Accept", "application/vnd.github+json")
        connection.setRequestProperty("User-Agent", "GeminiCLI-Android")
        connection.connectTimeout = 20000
        connection.readTimeout = 60000
        if (connection.responseCode !in 200..299) {
            throw IllegalStateException("GitHub download failed (${connection.responseCode})")
        }
        connection.inputStream.use { input ->
            BufferedInputStream(input).use { source ->
                FileOutputStream(target).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = source.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                    }
                }
            }
        }
    }

    private fun unzip(zip: File, target: File) {
        ZipInputStream(BufferedInputStream(zip.inputStream())).use { input ->
            var entry = input.nextEntry
            while (entry != null) {
                val parts = entry.name.replace('\\', '/').split('/').drop(1)
                if (parts.isNotEmpty()) {
                    val output = File(target, parts.joinToString("/"))
                    val canonical = output.canonicalFile
                    if (!canonical.path.startsWith(target.canonicalPath + File.separator)) {
                        throw IllegalStateException("Unsafe repository path")
                    }
                    if (entry.isDirectory) {
                        canonical.mkdirs()
                    } else {
                        canonical.parentFile?.mkdirs()
                        FileOutputStream(canonical).use { out -> copy(input, out) }
                    }
                }
                input.closeEntry()
                entry = input.nextEntry
            }
        }
    }

    private fun copy(input: InputStream, output: FileOutputStream) {
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            output.write(buffer, 0, read)
        }
    }
}
