package dev.geminicli.android

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Observable state shared by the Node bootstrap and the Compose UI. */
object RuntimeState {
    var port by mutableIntStateOf(0)
        private set
    var token by mutableStateOf("")
        private set
    var ready by mutableStateOf(false)
        private set
    var lastError by mutableStateOf<String?>(null)
        private set
    var importedFile by mutableStateOf<String?>(null)
        private set

    fun setRuntime(port: Int, token: String) {
        this.port = port
        this.token = token
        lastError = null
        ready = true
    }

    fun setError(message: String?) {
        lastError = message
        ready = false
    }

    fun setImportedFileName(name: String?) {
        importedFile = name
    }

    fun clearImportedFile() {
        importedFile = null
    }
}
