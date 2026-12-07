package dev.geminicli.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [33])
class ArtifactParserTest {
    @Test
    fun parsesFileAndImageMarkersInsideWorkspace() {
        val root = File.createTempFile("artifact", "").apply { delete(); mkdirs() }
        val image = File(root, "preview.png").apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
        val doc = File(root, "report.txt").apply { writeText("hello") }
        val output = """
            ${ArtifactParser.MARKER}{"kind":"image","path":"preview.png","name":"preview.png","size":4}
            ${ArtifactParser.MARKER}{"kind":"file","path":"report.txt","name":"report.txt","size":5}
        """.trimIndent()
        val parsed = ArtifactParser.parse(output, root)
        assertEquals(listOf("image", "file"), parsed.map { it.display })
        assertEquals(image.length(), parsed.first().size)
        assertEquals(doc.length(), parsed.last().size)
        assertTrue(parsed.first().isImage)
        root.deleteRecursively()
    }

    @Test
    fun parsesWorkspaceArtifactLogAndClearsIt() {
        val root = File.createTempFile("artifact-log", "").apply { delete(); mkdirs() }
        val meta = File(root, ".gemini").apply { mkdirs() }
        File(root, "report.txt").writeText("hello")
        File(meta, "artifacts.jsonl").writeText(
            """{"kind":"file","path":"report.txt","name":"report.txt","size":5}\n""",
        )
        val parsed = ArtifactParser.parseWorkspace(root)
        assertEquals(listOf("report.txt"), parsed.map { it.name })
        ArtifactParser.clearWorkspace(root)
        assertTrue(ArtifactParser.parseWorkspace(root).isEmpty())
        root.deleteRecursively()
    }

    @Test
    fun parsesArtifactsAttachedToToolResults() {
        val root = File.createTempFile("artifact-event", "").apply { delete(); mkdirs() }
        File(root, "preview.png").writeBytes(byteArrayOf(1, 2, 3))
        val array = JSONArray().put(
            JSONObject()
                .put("kind", "image")
                .put("path", "preview.png")
                .put("name", "preview.png"),
        )
        val parsed = ArtifactParser.parseArtifacts(array, root)
        assertEquals(1, parsed.size)
        assertTrue(parsed.first().isImage)
        assertEquals("preview.png", parsed.first().name)
        root.deleteRecursively()
    }

    @Test
    fun parsesVideoArtifactsWithoutMarkingThemAsImages() {
        val root = File.createTempFile("artifact-video", "").apply { delete(); mkdirs() }
        File(root, "clip.mp4").writeBytes(byteArrayOf(1, 2, 3, 4))
        val array = JSONArray().put(
            JSONObject()
                .put("kind", "video")
                .put("path", "clip.mp4")
                .put("name", "clip.mp4"),
        )
        val parsed = ArtifactParser.parseArtifacts(array, root)
        assertEquals("video", parsed.single().display)
        assertEquals(false, parsed.single().isImage)
        root.deleteRecursively()
    }

    @Test
    fun ignoresPathsOutsideWorkspace() {
        val root = File.createTempFile("artifact", "").apply { delete(); mkdirs() }
        val outside = File.createTempFile("outside", ".txt").apply { writeText("no") }
        val output = """${ArtifactParser.MARKER}{"kind":"file","path":"${outside.absolutePath}"}"""
        assertTrue(ArtifactParser.parse(output, root).isEmpty())
        root.deleteRecursively()
        outside.delete()
    }
}
