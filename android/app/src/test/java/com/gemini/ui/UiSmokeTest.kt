package com.gemini.ui

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import dev.geminicli.android.RuntimeState
import dev.geminicli.android.UiActions
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class UiSmokeTest {
    @get:Rule
    val compose = createComposeRule()

    private val actions = object : UiActions {
        override fun importFile() = Unit
        override fun restartApp() = Unit
        override fun exitApp() = Unit
        override fun openUrl(url: String) = Unit
        override fun copyText(text: String) = Unit
        override fun readClipboard(): String = ""
    }

    @Test
    fun chatHomeRenders() {
        RuntimeState.setRuntime(1234, "test-token")
        compose.setContent { GeminiApp(actions) }
        compose.onNodeWithText("Where should we start?").assertExists()
    }
}
