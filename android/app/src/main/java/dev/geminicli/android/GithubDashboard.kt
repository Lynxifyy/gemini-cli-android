package dev.geminicli.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlin.concurrent.thread

data class GithubRepoStat(
    val fullName: String,
    val name: String,
    val description: String,
    val private: Boolean,
    val fork: Boolean,
    val stars: Int,
    val forks: Int,
    val openIssues: Int,
    val language: String,
    val updatedAt: String,
    val htmlUrl: String,
    val defaultBranch: String,
)

data class GithubProfileStat(
    val login: String,
    val name: String,
    val bio: String,
    val avatarUrl: String,
    val followers: Int,
    val following: Int,
    val publicRepos: Int,
    val privateRepos: Int,
)

data class GithubStats(
    val repoCount: Int,
    val stars: Int,
    val forks: Int,
    val openIssues: Int,
    val followers: Int,
    val following: Int,
    val languages: Int,
    val topLanguage: String,
) {
    val badge: String
        get() = when {
            stars >= 1_000 -> "Galaxy brain"
            stars >= 100 -> "Star magnet"
            stars >= 10 -> "Rising star"
            repoCount >= 20 -> "Repo wrangler"
            repoCount > 0 -> "Fresh commit"
            else -> "New explorer"
        }
}

object GithubStatsCalculator {
    fun from(profile: GithubProfileStat?, repos: List<GithubRepoStat>): GithubStats {
        val languages = repos.map { it.language }.filter { it.isNotBlank() }
        val top = languages.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key.orEmpty()
        return GithubStats(
            repoCount = repos.size,
            stars = repos.sumOf { it.stars },
            forks = repos.sumOf { it.forks },
            openIssues = repos.sumOf { it.openIssues },
            followers = profile?.followers ?: 0,
            following = profile?.following ?: 0,
            languages = languages.toSet().size,
            topLanguage = top,
        )
    }
}

/** Loads the signed-in user's profile and every repository page for the GitHub dashboard. */
object GithubDashboard {
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var profile by mutableStateOf<GithubProfileStat?>(null)
        private set
    var repos by mutableStateOf<List<GithubRepoStat>>(emptyList())
        private set
    var loadedAt by mutableLongStateOf(0L)
        private set

    private var generation = 0
    private val main = Handler(Looper.getMainLooper())

    fun refresh(context: Context) {
        val app = context.applicationContext
        if (!GithubStore.connected) {
            error = "Connect GitHub to see your repositories and stats."
            profile = null
            repos = emptyList()
            loadedAt = 0L
            return
        }
        if (loading) return
        loading = true
        error = null
        val request = ++generation
        thread(name = "github-dashboard") {
            val token = GithubStore.token(app)
            val result = if (token.isBlank()) {
                Result.failure(IllegalStateException("GitHub sign-in expired"))
            } else {
                runCatching { fetch(token) }
            }
            main.post {
                if (request != generation) return@post
                loading = false
                result.onSuccess { data ->
                    profile = data.first
                    repos = data.second
                    loadedAt = System.currentTimeMillis()
                }.onFailure {
                    error = friendlyError(it)
                }
            }
        }
    }

    fun clear() {
        generation++
        loading = false
        error = null
        profile = null
        repos = emptyList()
        loadedAt = 0L
    }

    private fun fetch(token: String): Pair<GithubProfileStat, List<GithubRepoStat>> {
        val user = GithubStore.request(token, "/user")
        val profile = GithubProfileStat(
            login = user.optString("login"),
            name = user.optString("name").ifBlank { user.optString("login") },
            bio = user.optString("bio"),
            avatarUrl = user.optString("avatar_url"),
            followers = user.optInt("followers"),
            following = user.optInt("following"),
            publicRepos = user.optInt("public_repos"),
            privateRepos = user.optInt("total_private_repos"),
        )
        val found = LinkedHashMap<String, GithubRepoStat>()
        var page = 1
        while (page <= 5) {
            val array = GithubStore.requestArray(
                token,
                "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member&page=$page",
            )
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                val full = item.optString("full_name")
                if (full.isBlank()) continue
                found[full] = GithubRepoStat(
                    fullName = full,
                    name = item.optString("name").ifBlank { full.substringAfter('/') },
                    description = item.optString("description"),
                    private = item.optBoolean("private"),
                    fork = item.optBoolean("fork"),
                    stars = item.optInt("stargazers_count"),
                    forks = item.optInt("forks_count"),
                    openIssues = item.optInt("open_issues_count"),
                    language = item.optString("language"),
                    updatedAt = item.optString("updated_at"),
                    htmlUrl = item.optString("html_url"),
                    defaultBranch = item.optString("default_branch", "main"),
                )
            }
            if (array.length() < 100) break
            page++
        }
        return profile to found.values.toList()
    }

    private fun friendlyError(error: Throwable): String {
        val message = error.message.orEmpty()
        return when {
            message.contains("401") || message.contains("Bad credentials") ->
                "GitHub sign-in expired. Reconnect GitHub."
            message.contains("403") || message.contains("rate limit") ->
                "GitHub is rate-limiting requests. Try again in a few minutes."
            message.contains("404") ->
                "GitHub could not find this account. Reconnect GitHub."
            else -> "Could not load GitHub stats: ${message.ifBlank { "unknown error" }}"
        }
    }
}
