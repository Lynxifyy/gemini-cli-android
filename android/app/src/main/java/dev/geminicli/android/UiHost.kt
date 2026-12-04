package dev.geminicli.android

import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import com.gemini.ui.GeminiApp

object UiHost {
    @JvmStatic
    fun install(view: ComposeView, actions: UiActions) {
        view.setViewCompositionStrategy(
            ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed,
        )
        view.setContent {
            GeminiApp(actions)
        }
    }
}
