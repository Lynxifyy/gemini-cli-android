package dev.geminicli.android

import kotlin.math.ceil

/** A quota or rate-limit failure reported by the Gemini API. */
data class RateLimit(
    val retryAfterSeconds: Int,
    val terminal: Boolean,
    val detail: String,
) {
    val retryable: Boolean
        get() = !terminal && retryAfterSeconds in 1..90
}

/**
 * Turns the CLI's verbose API error into a short message the app can act on.
 * The CLI already retries internally; this handles the final exhausted error.
 */
object RateLimitParser {
    private val retryPattern = Regex(
        """(?i)(?:please\s+)?retry\s+(?:in|after)\s+([0-9]+(?:\.[0-9]+)?)\s*(ms|milliseconds?|s|sec(?:onds?)?)?""",
    )
    private val retryJsonPattern = Regex(
        """(?i)"retry(?:Delay|After)"\s*:\s*"?([0-9]+(?:\.[0-9]+)?)\s*(ms|s)?""",
    )
    private val zeroLimit = Regex("""(?i)limit:\s*0(?!\d|\.\d)""")
    private val status429 = Regex("""(?i)\b429\b""")

    fun parse(text: String?): RateLimit? {
        val raw = text?.trim().orEmpty()
        if (raw.isBlank()) return null
        val lower = raw.lowercase()
        val quota = lower.contains("quota") ||
            lower.contains("rate limit") ||
            lower.contains("resource_exhausted") ||
            lower.contains("too many requests") ||
            lower.contains("exceeded your current quota") ||
            lower.contains("free_tier") ||
            status429.containsMatchIn(raw)
        if (!quota) return null

        val terminal = zeroLimit.containsMatchIn(raw) ||
            lower.contains("terminalquota") ||
            lower.contains("spending cap")
        val seconds = retrySeconds(raw) ?: if (terminal) 0 else 30
        return RateLimit(seconds.coerceIn(0, 600), terminal, raw)
    }

    fun friendly(rate: RateLimit, retrying: Boolean = false): String {
        if (rate.terminal) {
            return "Gemini has no quota for this model on the current API key. " +
                "Choose another model in the model menu or add a paid API key in Settings → API key."
        }
        if (retrying) {
            return "Gemini hit its free-tier rate limit. Retrying automatically in about " +
                "${rate.retryAfterSeconds}s…"
        }
        return "Gemini hit its free-tier rate limit. Try again in about ${rate.retryAfterSeconds}s, " +
            "switch to a lighter model, or add a paid API key in Settings → API key."
    }

    private fun retrySeconds(text: String): Int? {
        val match = retryPattern.find(text) ?: retryJsonPattern.find(text) ?: return null
        val value = match.groupValues.getOrNull(1)?.toDoubleOrNull() ?: return null
        val unit = match.groupValues.getOrNull(2).orEmpty().lowercase()
        val seconds = if (unit.startsWith("ms") || unit.startsWith("milli")) value / 1000.0 else value
        return ceil(seconds).toInt().coerceAtLeast(1)
    }
}
