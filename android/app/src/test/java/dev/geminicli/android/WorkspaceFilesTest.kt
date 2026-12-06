package dev.geminicli.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33])
class WorkspaceFilesTest {
    @Test
    fun changedSinceReportsCreatedAndModifiedFiles() {
        val root = File.createTempFile("workspace", "").apply { delete(); mkdirs() }
        File(root, "src").mkdirs()
        val existing = File(root, "src/old.kt").apply { writeText("old") }
        val before = WorkspaceFiles.snapshot(root)
        existing.writeText("new content")
        File(root, "image.png").writeBytes(byteArrayOf(1, 2, 3))
        val changed = WorkspaceFiles.changedSince(root, before)
        assertEquals(setOf("src/old.kt", "image.png"), changed.map { it.name }.toSet())
        assertTrue(changed.any { it.name == "image.png" && it.size == 3L })
        root.deleteRecursively()
    }

    @Test
    fun ignoresBuildAndGitDirectories() {
        val root = File.createTempFile("workspace", "").apply { delete(); mkdirs() }
        File(root, ".git").mkdirs()
        File(root, "build").mkdirs()
        File(root, "node_modules").mkdirs()
        File(root, ".git/config").writeText("secret")
        File(root, "build/out.bin").writeBytes(byteArrayOf(1))
        File(root, "node_modules/pkg.js").writeText("x")
        File(root, "README.md").writeText("ok")
        assertEquals(1, WorkspaceFiles.snapshot(root).size)
        root.deleteRecursively()
    }
}
