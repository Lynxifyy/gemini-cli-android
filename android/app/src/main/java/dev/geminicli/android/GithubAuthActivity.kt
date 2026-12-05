package dev.geminicli.android

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import kotlin.concurrent.thread

/**
 * GitHub connection used by the setup wizard and the repository workspace.
 *
 * A personal access token is the fallback when no OAuth client ID is compiled
 * into the build. The token is stored only in this app's private preferences.
 */
class GithubAuthActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#131314")
        window.navigationBarColor = Color.parseColor("#131314")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#131314"))
            setPadding(dp(24), dp(28), dp(24), dp(24))
        }
        root.addView(TextView(this).apply {
            text = "Connect GitHub"
            setTextColor(Color.WHITE)
            textSize = 26f
        })
        root.addView(TextView(this).apply {
            text = "Signing in lets Gemini view repositories, edit files and commit changes with your account. Paste a GitHub personal access token with repo and read:user access."
            setTextColor(Color.parseColor("#C4C7C5"))
            textSize = 14f
            setPadding(0, dp(12), 0, dp(16))
        })
        val token = EditText(this).apply {
            hint = "ghp_… or github_pat_…"
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#8E918F"))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(true)
        }
        root.addView(token, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ))
        val progress = TextView(this).apply {
            setTextColor(Color.parseColor("#A8C7FA"))
            textSize = 13f
            setPadding(0, dp(12), 0, 0)
        }
        root.addView(progress)
        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(0, dp(20), 0, 0)
        }
        buttons.addView(Button(this).apply {
            text = "Cancel"
            setOnClickListener { finish() }
        })
        buttons.addView(Button(this).apply {
            text = "Sign in"
            setOnClickListener {
                val value = token.text.toString().trim()
                if (value.isEmpty()) {
                    Toast.makeText(this@GithubAuthActivity, "Enter a GitHub token", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                isEnabled = false
                progress.text = "Checking your GitHub account…"
                thread(name = "github-token-check") {
                    val result = GithubStore.signInWithToken(this@GithubAuthActivity, value)
                    runOnUiThread {
                        if (result.isSuccess) {
                            setResult(RESULT_OK)
                            finish()
                        } else {
                            isEnabled = true
                            progress.text = result.exceptionOrNull()?.message ?: "GitHub sign-in failed"
                        }
                    }
                }
            }
        })
        root.addView(buttons)
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()
}
