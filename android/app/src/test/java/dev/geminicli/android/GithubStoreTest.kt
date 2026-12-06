package dev.geminicli.android

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33])
class GithubStoreTest {
    private val context get() = RuntimeEnvironment.getApplication()

    @After
    fun clear() = GithubStore.clear(context)

    @Test
    fun exportsAndRestoresLinkedAccount() {
        GithubStore.save(context, "gho_test", "octocat", "Octo Cat", "https://example.test/a.png")
        GithubStore.setRepository(context, "octocat/hello")
        GithubStore.setLinkedEmail(context, "user@example.com")
        val raw = GithubStore.exportAccount()

        GithubStore.clear(context)
        assertFalse(GithubStore.connected)
        assertTrue(GithubStore.restoreAccount(context, raw))
        assertTrue(GithubStore.connected)
        assertEquals("octocat", GithubStore.login)
        assertEquals("octocat/hello", GithubStore.repository)
        assertEquals("user@example.com", GithubStore.linkedEmail)
    }

    @Test
    fun exportsAndRestoresOAuthRefreshMetadata() {
        GithubStore.save(context, "gho_test", "octocat", "Octo Cat", "")
        GithubStore.saveOAuth(context, "gho_test", "ghr_refresh", 123_456L)
        val raw = GithubStore.exportAccount()

        GithubStore.clear(context)
        assertTrue(GithubStore.restoreAccount(context, raw))
        assertEquals("ghr_refresh", GithubStore.refreshToken(context))
        assertEquals(123_456L, GithubStore.expiresAt(context))
    }
}
