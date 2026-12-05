package com.gemini.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.LinkInteractionListener
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal sealed interface MarkdownBlock {
    data class Paragraph(val text: String) : MarkdownBlock
    data class Heading(val level: Int, val text: String) : MarkdownBlock
    data class Code(val language: String, val body: String) : MarkdownBlock
    data class Quote(val text: String) : MarkdownBlock
    data class Bullets(val items: List<String>) : MarkdownBlock
    data class Ordered(val items: List<String>) : MarkdownBlock
    data class Table(val header: List<String>, val rows: List<List<String>>) : MarkdownBlock
    data object Rule : MarkdownBlock
}

private val headingPattern = Regex("^(#{1,6})\\s+(.*)$")
private val bulletPattern = Regex("^\\s*[-*+]\\s+(.*)$")
private val orderedPattern = Regex("^\\s*\\d+[.)]\\s+(.*)$")
private val quotePattern = Regex("^\\s*>\\s?(.*)$")
private val tableRule = Regex("^\\s*:?-{3,}:?\\s*$")

private fun isTableSeparator(line: String): Boolean {
    val cells = line.trim().trim('|').split('|')
    return cells.isNotEmpty() && cells.all { tableRule.matches(it.trim()) }
}

private fun tableCells(line: String): List<String> =
    line.trim().trim('|').split('|').map { it.trim() }

private fun startsBlock(line: String): Boolean {
    val trimmed = line.trimStart()
    return trimmed.startsWith("```") ||
        headingPattern.matches(line) ||
        bulletPattern.matches(line) ||
        orderedPattern.matches(line) ||
        quotePattern.matches(line) ||
        trimmed == "---" || trimmed == "***" || trimmed == "___"
}

internal fun parseMarkdown(markdown: String): List<MarkdownBlock> {
    val lines = markdown.replace("\r\n", "\n").replace('\r', '\n').split('\n')
    val blocks = mutableListOf<MarkdownBlock>()
    var index = 0
    while (index < lines.size) {
        val line = lines[index]
        if (line.isBlank()) {
            index++
            continue
        }
        val trimmed = line.trimStart()
        if (trimmed.startsWith("```")) {
            val language = trimmed.removePrefix("```").trim()
            val body = StringBuilder()
            index++
            while (index < lines.size && !lines[index].trimStart().startsWith("```")) {
                if (body.isNotEmpty()) body.append('\n')
                body.append(lines[index])
                index++
            }
            if (index < lines.size) index++
            blocks += MarkdownBlock.Code(language, body.toString())
            continue
        }
        val heading = headingPattern.matchEntire(line)
        if (heading != null) {
            blocks += MarkdownBlock.Heading(
                heading.groupValues[1].length,
                heading.groupValues[2],
            )
            index++
            continue
        }
        if (trimmed == "---" || trimmed == "***" || trimmed == "___") {
            blocks += MarkdownBlock.Rule
            index++
            continue
        }
        if (quotePattern.matches(line)) {
            val quote = StringBuilder()
            while (index < lines.size) {
                val match = quotePattern.matchEntire(lines[index]) ?: break
                if (quote.isNotEmpty()) quote.append(' ')
                quote.append(match.groupValues[1])
                index++
            }
            blocks += MarkdownBlock.Quote(quote.toString())
            continue
        }
        if (bulletPattern.matches(line)) {
            val items = mutableListOf<String>()
            while (index < lines.size) {
                val match = bulletPattern.matchEntire(lines[index]) ?: break
                items += match.groupValues[1]
                index++
            }
            blocks += MarkdownBlock.Bullets(items)
            continue
        }
        if (orderedPattern.matches(line)) {
            val items = mutableListOf<String>()
            while (index < lines.size) {
                val match = orderedPattern.matchEntire(lines[index]) ?: break
                items += match.groupValues[1]
                index++
            }
            blocks += MarkdownBlock.Ordered(items)
            continue
        }
        if (line.contains('|') && index + 1 < lines.size && isTableSeparator(lines[index + 1])) {
            val header = tableCells(line)
            val rows = mutableListOf<List<String>>()
            index += 2
            while (index < lines.size && lines[index].contains('|') && lines[index].isNotBlank()) {
                rows += tableCells(lines[index])
                index++
            }
            blocks += MarkdownBlock.Table(header, rows)
            continue
        }
        val paragraph = StringBuilder(line.trim())
        index++
        while (index < lines.size && lines[index].isNotBlank() && !startsBlock(lines[index])) {
            paragraph.append(' ').append(lines[index].trim())
            index++
        }
        blocks += MarkdownBlock.Paragraph(paragraph.toString())
    }
    return blocks
}

internal fun markdownInline(
    text: String,
    color: Color = Color.Unspecified,
    linkColor: Color = color,
    inlineCodeBackground: Color = Color(0x22888888),
    onLink: ((String) -> Unit)? = null,
): AnnotatedString = buildAnnotatedString {
    appendInline(this, text, SpanStyle(color = color), linkColor, inlineCodeBackground, onLink)
}

private fun appendInline(
    builder: AnnotatedString.Builder,
    text: String,
    style: SpanStyle,
    linkColor: Color,
    inlineCodeBackground: Color,
    onLink: ((String) -> Unit)? = null,
) {
    var index = 0
    while (index < text.length) {
        val char = text[index]
        if (char == '\\' && index + 1 < text.length) {
            builder.withStyle(style) { append(text[index + 1].toString()) }
            index += 2
            continue
        }
        if (char == '`') {
            val end = text.indexOf('`', index + 1)
            if (end > index) {
                builder.pushStyle(
                    style.merge(
                        SpanStyle(
                            fontFamily = FontFamily.Monospace,
                            background = inlineCodeBackground,
                        ),
                    ),
                )
                builder.append(text.substring(index + 1, end))
                builder.pop()
                index = end + 1
                continue
            }
        }
        val strong = when {
            text.startsWith("**", index) -> "**"
            text.startsWith("__", index) -> "__"
            else -> null
        }
        if (strong != null) {
            val end = text.indexOf(strong, index + 2)
            if (end > index) {
                appendInline(
                    builder,
                    text.substring(index + 2, end),
                    style.merge(SpanStyle(fontWeight = FontWeight.Bold)),
                    linkColor,
                    inlineCodeBackground,
                    onLink,
                )
                index = end + 2
                continue
            }
        }
        val emphasis = when {
            char == '*' -> "*"
            char == '_' -> "_"
            else -> null
        }
        if (emphasis != null) {
            val end = text.indexOf(emphasis, index + 1)
            if (end > index) {
                appendInline(
                    builder,
                    text.substring(index + 1, end),
                    style.merge(SpanStyle(fontStyle = androidx.compose.ui.text.font.FontStyle.Italic)),
                    linkColor,
                    inlineCodeBackground,
                    onLink,
                )
                index = end + 1
                continue
            }
        }
        if (text.startsWith("~~", index)) {
            val end = text.indexOf("~~", index + 2)
            if (end > index) {
                appendInline(
                    builder,
                    text.substring(index + 2, end),
                    style.merge(SpanStyle(textDecoration = TextDecoration.LineThrough)),
                    linkColor,
                    inlineCodeBackground,
                    onLink,
                )
                index = end + 2
                continue
            }
        }
        if (char == '[') {
            val labelEnd = text.indexOf("](", index + 1)
            if (labelEnd > index) {
                val urlEnd = text.indexOf(')', labelEnd + 2)
                if (urlEnd > labelEnd) {
                    val label = text.substring(index + 1, labelEnd)
                    val url = text.substring(labelEnd + 2, urlEnd).trim()
                    val listener = onLink?.let { handler ->
                        object : LinkInteractionListener {
                            override fun onClick(link: LinkAnnotation) = handler(url)
                        }
                    }
                    builder.withLink(LinkAnnotation.Url(url, linkInteractionListener = listener)) {
                        pushStyle(
                            style.merge(
                                SpanStyle(
                                    color = linkColor,
                                    textDecoration = TextDecoration.Underline,
                                ),
                            ),
                        )
                        append(label)
                        pop()
                    }
                    index = urlEnd + 1
                    continue
                }
            }
        }
        builder.withStyle(style) { append(char.toString()) }
        index++
    }
}

@Composable
fun MarkdownText(
    markdown: String,
    color: Color,
    modifier: Modifier = Modifier,
    fontSize: TextUnit = 16.sp,
    lineHeight: TextUnit = 26.sp,
    onLink: ((String) -> Unit)? = null,
) {
    val palette = LocalPal.current
    val blocks = remember(markdown) { parseMarkdown(markdown) }
    fun inlineMd(text: String, textColor: Color) =
        markdownInline(text, textColor, palette.accent, palette.input, onLink)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEach { block ->
            when (block) {
                is MarkdownBlock.Paragraph -> Text(
                    inlineMd(block.text, color),
                    color = color,
                    fontSize = fontSize,
                    lineHeight = lineHeight,
                )
                is MarkdownBlock.Heading -> Text(
                    inlineMd(block.text, color),
                    color = color,
                    fontSize = when (block.level) {
                        1 -> 26.sp
                        2 -> 22.sp
                        3 -> 19.sp
                        else -> 17.sp
                    },
                    fontWeight = FontWeight.Bold,
                    lineHeight = lineHeight,
                    modifier = Modifier.padding(top = 6.dp),
                )
                is MarkdownBlock.Code -> Surface(
                    color = palette.input,
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Box(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                            .padding(12.dp),
                    ) {
                        Text(
                            block.body,
                            color = color,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                        )
                    }
                }
                is MarkdownBlock.Quote -> Row(Modifier.fillMaxWidth()) {
                    Box(
                        Modifier.width(3.dp).height(28.dp)
                            .background(palette.accent, RoundedCornerShape(2.dp)),
                    )
                    Spacer(Modifier.width(10.dp))
                    Text(
                        inlineMd(block.text, palette.sub),
                        color = palette.sub,
                        fontSize = fontSize,
                        lineHeight = lineHeight,
                    )
                }
                is MarkdownBlock.Bullets -> block.items.forEach { item ->
                    Row(Modifier.fillMaxWidth()) {
                        Text("•", color = palette.sub, fontSize = fontSize)
                        Spacer(Modifier.width(10.dp))
                        Text(
                            inlineMd(item, color),
                            color = color,
                            fontSize = fontSize,
                            lineHeight = lineHeight,
                        )
                    }
                }
                is MarkdownBlock.Ordered -> block.items.forEachIndexed { number, item ->
                    Row(Modifier.fillMaxWidth()) {
                        Text("${number + 1}.", color = palette.sub, fontSize = fontSize)
                        Spacer(Modifier.width(10.dp))
                        Text(
                            inlineMd(item, color),
                            color = color,
                            fontSize = fontSize,
                            lineHeight = lineHeight,
                        )
                    }
                }
                is MarkdownBlock.Table -> Column(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth()) {
                        block.header.forEach { cell ->
                            Text(
                                inlineMd(cell, color),
                                Modifier.weight(1f).padding(6.dp),
                                color = color,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                    HorizontalDivider(color = palette.sub.copy(alpha = 0.3f))
                    block.rows.forEach { row ->
                        Row(Modifier.fillMaxWidth()) {
                            row.forEach { cell ->
                                Text(
                                    inlineMd(cell, color),
                                    Modifier.weight(1f).padding(6.dp),
                                    color = color,
                                    fontSize = 13.sp,
                                )
                            }
                        }
                    }
                }
                MarkdownBlock.Rule -> HorizontalDivider(color = palette.sub.copy(alpha = 0.3f))
            }
        }
    }
}
