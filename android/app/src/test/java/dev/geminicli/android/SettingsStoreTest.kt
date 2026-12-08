package dev.geminicli.android

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33])
class SettingsStoreTest {
    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        SettingsStore.setDeveloperMode(context, false)
        SettingsStore.setGoogleClientId(context, "")
        SettingsStore.setGoogleRedirectUri(context, "")
        SettingsStore.setActiveWorkspace(context, "")
    }

    @After
    fun tearDown() {
        SettingsStore.setDeveloperMode(context, false)
        SettingsStore.setGoogleClientId(context, "")
        SettingsStore.setGoogleRedirectUri(context, "")
        SettingsStore.setActiveWorkspace(context, "")
    }

    @Test
    fun builtInClientIdStaysLockedWhenDeveloperModeIsOff() {
        SettingsStore.setGoogleClientId(context, "custom-client.apps.googleusercontent.com")
        assertEquals(SettingsStore.DEFAULT_GOOGLE_CLIENT_ID, SettingsStore.googleClientId(context))
        assertEquals("custom-client.apps.googleusercontent.com", SettingsStore.googleClientIdOverride(context))
    }

    @Test
    fun developerModeAllowsACustomClientId() {
        SettingsStore.setDeveloperMode(context, true)
        SettingsStore.setGoogleClientId(context, "custom-client.apps.googleusercontent.com")
        assertEquals("custom-client.apps.googleusercontent.com", SettingsStore.googleClientId(context))
    }

    @Test
    fun blankDeveloperOverrideFallsBackToHiddenDefault() {
        SettingsStore.setDeveloperMode(context, true)
        SettingsStore.setGoogleClientId(context, "")
        assertEquals(SettingsStore.DEFAULT_GOOGLE_CLIENT_ID, SettingsStore.googleClientId(context))
    }

    @Test
    fun rustbucketModePersistsAndUnknownModesFallBack() {
        SettingsStore.setMode(context, "rustbucket")
        assertEquals("rustbucket", SettingsStore.mode(context))
        SettingsStore.setMode(context, "nonsense")
        assertEquals("chat", SettingsStore.mode(context))
    }

    @Test
    fun rustbucketModelToggleDefaultsOnAndPersists() {
        assertTrue(SettingsStore.rustbucketUseModel(context))
        SettingsStore.setRustbucketUseModel(context, false)
        assertFalse(SettingsStore.rustbucketUseModel(context))
        SettingsStore.setRustbucketUseModel(context, true)
        assertTrue(SettingsStore.rustbucketUseModel(context))
    }

    @Test
    fun rustbucketLocalModelEndpointPersists() {
        SettingsStore.setRustbucketLocalModelUrl(context, "  http://127.0.0.1:8080  ")
        assertEquals("http://127.0.0.1:8080", SettingsStore.rustbucketLocalModelUrl(context))
        SettingsStore.setRustbucketLocalModelUrl(context, "")
        assertEquals("", SettingsStore.rustbucketLocalModelUrl(context))
    }

    @Test
    fun taskStoreReadsTheActiveWorkspace() {
        val workspace = File(context.cacheDir, "task-workspace").apply { mkdirs() }
        SettingsStore.setActiveWorkspace(context, workspace.absolutePath)
        val meta = File(workspace, ".gemini").apply { mkdirs() }
        File(meta, "tasks.json").writeText(
            """{"tasks":[{"id":"build","name":"Build","description":"Pack it","progress":42,"status":"running"}]}""",
        )
        val tasks = AgentTaskStore.load(context)
        assertEquals(1, tasks.size)
        assertEquals("Build", tasks[0].name)
        assertEquals(42, tasks[0].progress)
        assertTrue(AgentTaskStore.file(context).path.contains("task-workspace"))
        AgentTaskStore.clear(context)
        assertFalse(AgentTaskStore.file(context).exists())
    }
}
