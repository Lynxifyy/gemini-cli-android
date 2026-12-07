package dev.geminicli.android

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ChatStoreTest {
    private val context get() = RuntimeEnvironment.getApplication()

    @Before
    fun clearBefore() = ChatStore.clear(context)

    @After
    fun clearAfter() = ChatStore.clear(context)

    private fun chat(id: String, title: String, updated: Long) = SavedChat(
        id = id,
        title = title,
        createdAt = updated,
        updatedAt = updated,
        sessionId = "session-$id",
        model = "auto",
        mode = "chat",
        turns = listOf(SavedTurn("$title prompt", "answer about $title", "Thinking", 2)),
    )

    @Test
    fun savesLoadsSearchesAndDeletes() {
        ChatStore.save(context, chat("a", "Gradle error", 10))
        ChatStore.save(context, chat("b", "Coroutine notes", 20))
        val loaded = ChatStore.load(context)
        assertEquals(listOf("b", "a"), loaded.map { it.id })
        assertEquals("session-b", loaded.first().sessionId)

        assertEquals(listOf("a"), ChatStore.search(context, "gradle").map { it.id })
        assertEquals(listOf("b"), ChatStore.search(context, "coroutine").map { it.id })

        ChatStore.delete(context, "b")
        assertEquals(listOf("a"), ChatStore.load(context).map { it.id })
        assertTrue(ChatStore.export(context).contains("Gradle error"))
    }

    @Test
    fun preservesRustbucketMode() {
        ChatStore.save(context, chat("rb", "Rustbucket chat", 40).copy(mode = "rustbucket"))
        assertEquals("rustbucket", ChatStore.load(context).first().mode)
    }

    @Test
    fun updatesExistingChatInPlace() {
        ChatStore.save(context, chat("a", "First title", 10))
        ChatStore.save(context, chat("a", "Updated title", 30))
        val loaded = ChatStore.load(context)
        assertEquals(1, loaded.size)
        assertEquals("Updated title", loaded.first().title)
        assertEquals(10, loaded.first().createdAt)
    }
}
