package dev.geminicli.android

interface UiActions {
    val webPreviewUrl: String? get() = null
    fun webPreview(url: String) {
        openUrl(url)
    }
    fun closeWebPreview() = Unit
    fun importFile()
    fun restartApp()
    fun exitApp()
    fun openUrl(url: String)
    fun copyText(text: String)
    fun shareText(text: String)
    fun readClipboard(): String
    fun startGoogleSignIn() = Unit
    fun startGithubSignIn() = Unit
    fun signOut() = Unit
    fun connectRepository() = Unit
    fun previewFile(path: String) = RuntimeState.openPreview(path)
    fun saveFile(path: String) = Unit
    fun answerQuestion(question: AgentQuestion, answer: String) = Unit
}
