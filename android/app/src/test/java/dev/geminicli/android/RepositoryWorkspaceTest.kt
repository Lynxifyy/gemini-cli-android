package dev.geminicli.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class RepositoryWorkspaceTest {
    private fun zip(vararg entries: Pair<String, String>): File {
        val file = File.createTempFile("repo", ".zip")
        ZipOutputStream(file.outputStream()).use { out ->
            entries.forEach { (name, body) ->
                out.putNextEntry(ZipEntry(name))
                out.write(body.toByteArray())
                out.closeEntry()
            }
        }
        return file
    }

    @Test
    fun extractsGithubStyleRootFolderWithoutDroppingFiles() {
        val target = File.createTempFile("workspace", "").apply { delete(); mkdirs() }
        RepositoryWorkspace.unzip(
            zip("owner-repo-abc/README.md" to "hello", "owner-repo-abc/src/main.rs" to "fn main() {}"),
            target,
        )
        assertTrue(File(target, "README.md").isFile)
        assertTrue(File(target, "src/main.rs").isFile)
        target.deleteRecursively()
    }

    @Test
    fun rejectsTraversalEntries() {
        val target = File.createTempFile("workspace", "").apply { delete(); mkdirs() }
        var rejected = false
        try {
            RepositoryWorkspace.unzip(zip("owner-repo-abc/../../evil.txt" to "bad"), target)
        } catch (_: IllegalStateException) {
            rejected = true
        }
        assertTrue(rejected)
        assertFalse(File(target.parentFile, "evil.txt").exists())
        target.deleteRecursively()
    }
}
