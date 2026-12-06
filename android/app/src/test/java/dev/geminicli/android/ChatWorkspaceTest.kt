package dev.geminicli.android

import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33])
class ChatWorkspaceTest {
    private val context get() = RuntimeEnvironment.getApplication()

    @Test
    fun givesEveryChatAnIsolatedDirectory() {
        val first = ChatWorkspace.prepare(context, "chat-one")
        val second = ChatWorkspace.prepare(context, "chat-two")
        assertNotEquals(first.absolutePath, second.absolutePath)
        assertTrue(first.isDirectory)
        assertTrue(second.isDirectory)
        assertTrue(java.io.File(first, "GEMINI.md").isFile)
    }

    @Test
    fun neverEscapesTheChatsDirectory() {
        val root = ChatWorkspace.prepare(context, "..")
        val chats = java.io.File(context.filesDir, "chats").canonicalFile
        assertTrue(root.canonicalPath.startsWith(chats.path + java.io.File.separator))
        val marker = java.io.File(context.filesDir, "marker.txt").apply { writeText("x") }
        ChatWorkspace.delete(context, "..")
        assertTrue(marker.exists())
    }
}
