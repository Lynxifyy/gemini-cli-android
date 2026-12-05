package dev.geminicli.android

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Account state shared by the Compose header and the OAuth activity. */
object ProfileStore {
    private const val PREFS = "gemini_settings"

    var signedIn by mutableStateOf(false)
        private set
    var email by mutableStateOf("")
        private set
    var name by mutableStateOf("")
        private set
    var pictureUrl by mutableStateOf("")
        private set

    fun load(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        signedIn = prefs.getBoolean("profileSignedIn", false)
        email = prefs.getString("profileEmail", "").orEmpty()
        name = prefs.getString("profileName", "").orEmpty()
        pictureUrl = prefs.getString("profilePicture", "").orEmpty()
    }

    fun save(context: Context, email: String, name: String, pictureUrl: String) {
        this.email = email
        this.name = name
        this.pictureUrl = pictureUrl
        signedIn = true
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("profileSignedIn", true)
            .putString("profileEmail", email)
            .putString("profileName", name)
            .putString("profilePicture", pictureUrl)
            .apply()
    }

    fun clear(context: Context) {
        signedIn = false
        email = ""
        name = ""
        pictureUrl = ""
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove("profileSignedIn")
            .remove("profileEmail")
            .remove("profileName")
            .remove("profilePicture")
            .apply()
    }
}
