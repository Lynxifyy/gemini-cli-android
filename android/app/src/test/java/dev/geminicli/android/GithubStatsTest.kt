package dev.geminicli.android

import org.junit.Assert.assertEquals
import org.junit.Test

class GithubStatsTest {
    private fun repo(name: String, stars: Int, forks: Int, issues: Int, language: String) =
        GithubRepoStat(
            fullName = "me/$name",
            name = name,
            description = "",
            private = false,
            fork = false,
            stars = stars,
            forks = forks,
            openIssues = issues,
            language = language,
            updatedAt = "",
            htmlUrl = "",
            defaultBranch = "main",
        )

    @Test
    fun totalsRepositoriesAndLanguages() {
        val repos = listOf(
            repo("one", 10, 2, 1, "Kotlin"),
            repo("two", 5, 1, 3, "Kotlin"),
            repo("three", 1, 0, 0, "Rust"),
        )
        val stats = GithubStatsCalculator.from(
            GithubProfileStat("me", "Me", "", "", 7, 3, 3, 0),
            repos,
        )
        assertEquals(3, stats.repoCount)
        assertEquals(16, stats.stars)
        assertEquals(3, stats.forks)
        assertEquals(4, stats.openIssues)
        assertEquals(7, stats.followers)
        assertEquals(2, stats.languages)
        assertEquals("Kotlin", stats.topLanguage)
        assertEquals("Rising star", stats.badge)
    }

    @Test
    fun emptyProfileStillHasFriendlyBadge() {
        val stats = GithubStatsCalculator.from(null, emptyList())
        assertEquals("New explorer", stats.badge)
        assertEquals(0, stats.repoCount)
    }
}
