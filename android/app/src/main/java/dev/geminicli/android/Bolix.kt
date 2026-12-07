package dev.geminicli.android

/**
 * Bolix is the tiny naming agent. It runs once per chat and derives a short,
 * stable title from the user's subject instead of showing the whole prompt.
 */
object Bolix {
    private val stop = setOf(
        "the", "a", "an", "and", "or", "but", "if", "then", "than", "that", "this",
        "these", "those", "to", "of", "in", "on", "for", "with", "from", "is", "are",
        "was", "were", "be", "been", "being", "it", "its", "as", "at", "by", "can",
        "could", "should", "would", "will", "just", "not", "you", "your", "we", "our",
        "they", "their", "i", "me", "my", "how", "what", "why", "when", "where", "who",
        "please", "need", "want", "help", "make", "fix", "add", "get", "set", "use",
    )

    fun name(prompt: String, answer: String = ""): String {
        val source = prompt.trim().ifBlank { answer.trim() }
        if (source.isBlank()) return "New chat"
        val words = source
            .replace(Regex("[`*_#>\\[\\]()]"), " ")
            .split(Regex("\\s+"))
            .map { it.trim(' ', '.', ',', ':', ';', '!', '?', '"', '\'') }
            .filter { it.length > 2 && it.lowercase() !in stop }
        val preferred = words.take(5).joinToString(" ") { word ->
            word.replaceFirstChar { it.uppercase() }
        }
        return (preferred.ifBlank { source.take(36) }).take(52).trim()
    }
}
