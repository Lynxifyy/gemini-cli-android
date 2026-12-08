package com.gemini.ui

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.graphics.Color
import dev.geminicli.android.ChatStore
import dev.geminicli.android.ChatWorkspace
import dev.geminicli.android.GithubStore
import dev.geminicli.android.ProfileStore
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.SavedChat
import dev.geminicli.android.SavedTurn
import dev.geminicli.android.SettingsStore
import dev.geminicli.android.UiActions
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class UiSmokeTest {
    @get:Rule
    val compose = createComposeRule()

    private var imported = false

    private val actions = object : UiActions {
        override fun importFile() { imported = true }
        override fun restartApp() = Unit
        override fun exitApp() = Unit
        override fun openUrl(url: String) = Unit
        override fun copyText(text: String) = Unit
        override fun shareText(text: String) = Unit
        override fun readClipboard(): String = ""
    }

    @Before
    fun reset() {
        val context = RuntimeEnvironment.getApplication()
        context.getSharedPreferences("gemini_settings", 0).edit().clear().commit()
        ChatStore.clear(context)
        ProfileStore.clear(context)
        GithubStore.load(context)
        SettingsStore.setSetupComplete(context, true)
        RuntimeState.setRuntime(1234, "test-token")
        RuntimeState.setCurrentChatId(null)
    }

    @Test
    fun chatHomeRendersWithoutUpgrade() {
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithText("Where should we start?").assertExists()
        compose.onNodeWithText("Upgrade").assertDoesNotExist()
    }

    @Test
    fun modelDropdownSelectsRealModel() {
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithText("Auto").performClick()
        compose.onNodeWithText("Deeper analysis").performClick()
        compose.onNodeWithText("Deeper analysis").assertExists()
        assert(SettingsStore.model(RuntimeEnvironment.getApplication()) == "gemini-3.1-pro-preview")
    }

    @Test
    fun taskModeShowsHintAndPersists() {
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithText("Task").performClick()
        compose.onNodeWithText("Task mode can edit files and run tools in the workspace.").assertExists()
        assert(SettingsStore.mode(RuntimeEnvironment.getApplication()) == "task")
    }

    @Test
    fun rustbucketModeShowsHintAndPersists() {
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithText("Rustbucket").performClick()
        compose.onNodeWithText(
            "Rustbucket is standalone: 260 tools, two local brains, fast code search, ground-truth symbol checks, build verification, web research, image/video generation, and C# for 2D/3D work. It never calls Gemini or needs an API key. The reasoning core handles intent, planning, code synthesis, and conversation; the native Rust/C++ brain handles scans, AST, symbols, and fixes.",
        ).assertExists()
        compose.waitForIdle()
        val context = RuntimeEnvironment.getApplication()
        assert(SettingsStore.mode(context) == "rustbucket")
        assert(SettingsStore.model(context) == "local-reasoner")
    }

    @Test
    fun rustbucketPaletteUsesWarmBlackAndOrangeGlow() {
        val palette = appearancePalette(true, dev.geminicli.android.UiAppearance(), rustbucket = true)
        assert(palette.bg == Color(0xFF0B0806))
        assert(palette.glow.red > palette.glow.blue)
        assert(palette.accent == Color(0xFFFF9D4D))
    }

    @Test
    fun firstRunWizardCanBeSkipped() {
        SettingsStore.setSetupComplete(RuntimeEnvironment.getApplication(), false)
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithText("Choose your language").assertExists()
        compose.onNodeWithText("Continue").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Welcome to Gemini").assertExists()
        compose.onNodeWithText("Skip for now").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Choose your default model").assertExists()
    }

    @Test
    fun plusButtonOpensImporter() {
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithContentDescription("Add").performClick()
        compose.onNodeWithText("Add file").performClick()
        assert(imported)
    }

    @Test
    fun avatarMenuOffersGoogleSignIn() {
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithContentDescription("Profile").performClick()
        compose.onNodeWithText("Sign in with Google").assertExists()
    }

    @Test
    fun githubScreenOnlyShowsGithubSignIn() {
        compose.setContent {
            GeminiTheme(true) { GithubScreen({}, actions) }
        }
        compose.onNodeWithText("Connect GitHub").assertExists()
        compose.onNodeWithText("Sign in with Google").assertDoesNotExist()
    }

    @Test
    fun markdownRendersFormattingWithoutMarkers() {
        compose.setContent {
            GeminiTheme(true) { MarkdownText("**hi** and `code`", androidx.compose.ui.graphics.Color.White) }
        }
        compose.onNodeWithText("hi and code").assertExists()
        compose.onNodeWithText("**hi** and `code`").assertDoesNotExist()
    }

    @Test
    fun workspaceDropdownListsEachChatWorkspace() {
        val context = RuntimeEnvironment.getApplication()
        val first = ChatWorkspace.prepare(context, "chat-a")
        val second = ChatWorkspace.prepare(context, "chat-b")
        listOf("chat-a" to "Chat A", "chat-b" to "Chat B").forEach { (id, title) ->
            ChatStore.save(
                context,
                SavedChat(
                    id = id,
                    title = title,
                    createdAt = 1,
                    updatedAt = if (id == "chat-a") 1 else 2,
                    sessionId = null,
                    model = "auto",
                    mode = "chat",
                    turns = listOf(SavedTurn("hello", "done", "Thinking", 2)),
                    workspace = if (id == "chat-a") first.absolutePath else second.absolutePath,
                ),
            )
        }
        RuntimeState.setCurrentChatId("chat-a")
        compose.setContent {
            GeminiTheme(true) { WorkspaceScreen({}, actions) }
        }
        compose.onNodeWithText("Chat A").performClick()
        compose.onNodeWithText("Chat B").assertExists()
        compose.onNodeWithText("Chat B").performClick()
        compose.onAllNodesWithText(second.absolutePath).onFirst().assertExists()
    }

    @Test
    fun searchShowsSavedChats() {
        val chat = SavedChat(
            id = "1",
            title = "Gradle fix",
            createdAt = 1,
            updatedAt = 1,
            sessionId = null,
            model = "auto",
            mode = "chat",
            turns = listOf(SavedTurn("fix gradle", "done", "Thinking", 2)),
        )
        compose.setContent {
            GeminiTheme(true) { SearchScreen(listOf(chat), {}, {}) }
        }
        compose.onNodeWithText("Gradle fix").assertExists()
    }
}
