package dev.geminicli.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RateLimitParserTest {
    @Test
    fun parsesFreeTierRetryHint() {
        val rate = RateLimitParser.parse(
            "API Error: You exceeded your current quota, please check your plan and billing details. " +
                "Quota exceeded for metric: generate_content_free_tier_input_token_count, limit: 250000. " +
                "Please retry in 50.648860442s.",
        )
        assertEquals(51, rate?.retryAfterSeconds)
        assertFalse(rate?.terminal ?: true)
        assertTrue(rate?.retryable ?: false)
    }

    @Test
    fun parsesMillisecondsAndJsonRetryDelay() {
        assertEquals(1, RateLimitParser.parse("429 rate limit; retry in 900ms")?.retryAfterSeconds)
        assertEquals(12, RateLimitParser.parse("{\"retryDelay\":\"12s\",\"quota\":true}")?.retryAfterSeconds)
    }

    @Test
    fun treatsZeroLimitAsTerminal() {
        val rate = RateLimitParser.parse("API Error: quota exceeded, limit: 0")
        assertEquals(0, rate?.retryAfterSeconds)
        assertTrue(rate?.terminal ?: false)
        assertFalse(rate?.retryable ?: true)
    }

    @Test
    fun ignoresUnrelatedErrors() {
        assertNull(RateLimitParser.parse("Connection refused"))
        assertNull(RateLimitParser.parse(""))
    }

    @Test
    fun friendlyMessageAvoidsRawApiDump() {
        val rate = RateLimitParser.parse("API Error: quota exceeded. Please retry in 50s")!!
        val message = RateLimitParser.friendly(rate)
        assertTrue(message.contains("free-tier rate limit"))
        assertTrue(message.contains("50s"))
        assertFalse(message.contains("billing details"))
    }
}
