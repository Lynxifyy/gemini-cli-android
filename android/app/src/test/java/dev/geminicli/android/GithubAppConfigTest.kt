package dev.geminicli.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33])
class GithubAppConfigTest {
    @Test
    fun acceptsInstallCallbackWithoutState() {
        assertTrue(
            GithubAppConfig.callbackMatches(
                "https://lynxifyy.github.io/gemini-cli-android/github-callback" +
                    "?code=abc&installation_id=189709770&setup_action=install",
            ),
        )
    }

    @Test
    fun acceptsInstallCallbackWithoutCode() {
        assertTrue(
            GithubAppConfig.callbackMatches(
                "https://lynxifyy.github.io/gemini-cli-android/github-callback" +
                    "?installation_id=189709770&setup_action=install",
            ),
        )
    }

    @Test
    fun rejectsInstallCallbackOnUntrustedHost() {
        assertFalse(
            GithubAppConfig.callbackMatches(
                "https://evil.example/callback?installation_id=189709770&setup_action=install",
            ),
        )
    }

    @Test
    fun rejectsUrlWithoutCode() {
        assertFalse(
            GithubAppConfig.callbackMatches(
                "https://example.com/not-a-callback",
            ),
        )
    }
}
