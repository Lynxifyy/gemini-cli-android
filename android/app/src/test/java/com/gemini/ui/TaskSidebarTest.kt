package com.gemini.ui

import dev.geminicli.android.AgentTask
import org.junit.Assert.assertEquals
import org.junit.Test

class TaskSidebarTest {
    @Test
    fun completedTasksAreHidden() {
        val tasks = listOf(
            AgentTask("a", "Build", "", 100, "done"),
            AgentTask("b", "Test", "", 40, "running"),
            AgentTask("c", "Ship", "", 100, "done"),
        )
        assertEquals(listOf("b"), activeTasks(tasks).map { it.id })
    }

    @Test
    fun allCompletedProducesEmptySidebar() {
        val tasks = listOf(
            AgentTask("a", "Build", "", 100, "done"),
            AgentTask("b", "Test", "", 100, "done"),
        )
        assertEquals(emptyList<AgentTask>(), activeTasks(tasks))
    }
}
