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
    var pendingAttachments by mutableStateOf<List<Attachment>>(emptyList())
        private set
    var previewFilePath by mutableStateOf<String?>(null)
        private set
    var backupMessage by mutableStateOf<String?>(null)
        private set
    var historyRevision by mutableIntStateOf(0)
        private set
    var repositoryPickerOpen by mutableStateOf(false)
        private set
    var repositories by mutableStateOf<List<RepositoryOption>>(emptyList())
        private set
    var repositoryLoading by mutableStateOf(false)
        private set
    var repositoryBusy by mutableStateOf(false)
        private set
    var repositoryMessage by mutableStateOf("")
        private set
    var repositoryError by mutableStateOf<String?>(null)
        private set
    var activeChatId by mutableStateOf<String?>(null)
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

    fun addPendingAttachment(attachment: Attachment) {
        pendingAttachments = pendingAttachments + attachment
    }

    fun removePendingAttachment(name: String) {
        pendingAttachments = pendingAttachments.filterNot { it.name == name }
    }

    fun clearPendingAttachments() {
        pendingAttachments = emptyList()
    }

    fun openPreview(path: String) {
        previewFilePath = path
    }

    fun closePreview() {
        previewFilePath = null
    }

    fun updateBackupMessage(message: String?) {
        backupMessage = message
    }

    fun bumpHistory() {
        historyRevision++
    }

    fun setCurrentChatId(id: String?) {
        activeChatId = id
    }

    fun openRepositoryPicker() {
        repositoryPickerOpen = true
        repositoryLoading = true
        repositoryBusy = false
        repositoryError = null
        repositoryMessage = "Loading repositories…"
    }

    fun closeRepositoryPicker() {
        repositoryPickerOpen = false
        repositoryLoading = false
        repositoryBusy = false
    }

    fun updateRepositories(list: List<RepositoryOption>) {
        repositories = list
        repositoryLoading = false
        repositoryMessage = if (list.isEmpty()) "No repositories found" else ""
    }

    fun updateRepositoryError(message: String?) {
        repositoryError = message
        repositoryLoading = false
        repositoryBusy = false
    }

    fun setRepositoryBusy(busy: Boolean, message: String = "") {
        repositoryBusy = busy
        repositoryMessage = message
    }
}
