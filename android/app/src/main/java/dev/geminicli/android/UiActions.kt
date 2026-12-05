package dev.geminicli.android

interface UiActions {
    fun importFile()
    fun restartApp()
    fun exitApp()
    fun openUrl(url: String)
    fun copyText(text: String)
    fun shareText(text: String)
    fun readClipboard(): String
    fun startGoogleSignIn() = Unit
    fun signOut() = Unit
}
