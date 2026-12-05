package com.gemini.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownTest {
    @Test
    fun inlineBoldAndCodeAreStyled() {
        val text = markdownInline("**hi** and `code`", Color.White)
        assertEquals("hi and code", text.text)
        assertTrue(text.spanStyles.any { it.item.fontWeight == FontWeight.Bold })
        assertTrue(text.spanStyles.any { it.item.fontFamily != null })
    }

    @Test
    fun linksAndStrikeAreStyled() {
        val text = markdownInline("~~old~~ [site](https://example.com)", Color.White)
        assertEquals("old site", text.text)
        assertTrue(text.spanStyles.any { it.item.textDecoration == TextDecoration.LineThrough })
        assertTrue(text.spanStyles.any { it.item.textDecoration == TextDecoration.Underline })
    }

    @Test
    fun blocksIncludeHeadingsListsAndCode() {
        val blocks = parseMarkdown("# Title\n\n- one\n- two\n\n```kotlin\nval x = 1\n```")
        assertTrue(blocks.any { it is MarkdownBlock.Heading && it.level == 1 })
        assertTrue(blocks.any { it is MarkdownBlock.Bullets && it.items == listOf("one", "two") })
        assertTrue(blocks.any { it is MarkdownBlock.Code && it.body == "val x = 1" })
    }
}
