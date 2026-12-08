package dev.geminicli.android

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ChatClientTest {
    @Test
    fun sendsRustbucketModeAttachmentsAndHistory() = runBlocking {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val captured = AtomicReference("")
        val worker = thread {
            server.accept().use { socket ->
                val reader = socket.getInputStream().bufferedReader()
                reader.readLine()
                var length = 0
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.startsWith("Content-Length:", ignoreCase = true)) {
                        length = line.substringAfter(':').trim().toIntOrNull() ?: 0
                    }
                }
                val body = StringBuilder()
                repeat(length) { body.append(reader.read().toChar()) }
                captured.set(body.toString())
                val responseBody = "event: result\ndata: {\"type\":\"result\",\"status\":\"success\"}\n\n"
                val response = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n" +
                    "Content-Length: ${responseBody.toByteArray().size}\r\nConnection: close\r\n\r\n$responseBody"
                socket.getOutputStream().write(response.toByteArray())
                socket.getOutputStream().flush()
            }
        }
        RuntimeState.setRuntime(server.localPort, "token")
        val context = RuntimeEnvironment.getApplication()
        ChatClient(context).stream(
            "inspect",
            null,
            mode = "rustbucket",
            workspace = context.filesDir.absolutePath,
            attachments = listOf(
                Attachment("pic.png", "/tmp/pic.png", 3, true, isImage = true),
            ),
            history = listOf("earlier" to "answer"),
        ) { }
        server.close()
        worker.join()
        val payload = captured.get()
        assert(payload.contains("\"mode\":\"rustbucket\""))
        assert(payload.contains("\"attachments\""))
        assert(payload.contains("\"history\""))
        assert(payload.contains("\"useModel\":true"))
    }

    @Test
    fun parsesSseEventsAndSession() = runBlocking {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val worker = thread {
            server.accept().use { socket ->
                val reader = socket.getInputStream().bufferedReader()
                reader.readLine()
                var length = 0
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.startsWith("Content-Length:", ignoreCase = true)) {
                        length = line.substringAfter(':').trim().toIntOrNull() ?: 0
                    }
                }
                repeat(length) { reader.read() }
                val body = "event: init\ndata: {\"type\":\"init\",\"session_id\":\"s1\"}\n\n" +
                    "event: message\ndata: {\"type\":\"message\",\"role\":\"assistant\",\"content\":\"hi\",\"delta\":true}\n\n" +
                    "event: result\ndata: {\"type\":\"result\",\"status\":\"success\"}\n\n"
                val response = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n" +
                    "Content-Length: ${body.toByteArray().size}\r\nConnection: close\r\n\r\n$body"
                socket.getOutputStream().write(response.toByteArray())
                socket.getOutputStream().flush()
            }
        }
        RuntimeState.setRuntime(server.localPort, "token")
        val context = RuntimeEnvironment.getApplication()
        val types = mutableListOf<String>()
        val session = ChatClient(context).stream("hello", null) { event ->
            types.add(event.optString("type"))
        }
        server.close()
        worker.join()
        assertEquals(listOf("init", "message", "result"), types)
        assertEquals("s1", session)
    }
}
