package dev.geminicli.android

import android.content.Context
import android.os.Build
import android.system.Os
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

/**
 * Prepares the writable tool directory that Gemini's shell tool sees.
 *
 * Android already has a toybox shell and many POSIX utilities. The bundled
 * BusyBox fills the gaps that toybox does not cover (notably unzip, awk and
 * mktemp behavior), while GNU make is provided for small native builds.
 */
object ToolEnvironment {
    private const val TAG = "GeminiTools"
    private const val ASSET_ROOT = "tools"

    private val ABI_ASSETS = mapOf(
        "arm64-v8a" to "arm64-v8a",
        "armeabi-v7a" to "armeabi-v7a",
        "x86_64" to "x86_64",
    )

    private val BUSYBOX_APPLETS = listOf(
        "awk", "basename", "bunzip2", "bzcat", "cat", "chmod", "chown", "cmp",
        "cp", "cut", "date", "dd", "diff", "dirname", "du", "echo", "egrep",
        "env", "expr", "false", "find", "grep", "gunzip", "gzip", "head",
        "hexdump", "ln", "ls", "md5sum", "mkdir", "mktemp", "mv", "nc", "od",
        "paste", "patch", "printf", "ps", "pwd", "readlink", "realpath", "rm",
        "rmdir", "sed", "seq", "sha1sum", "sha256sum", "sha512sum", "sleep",
        "sort", "split", "stat", "strings", "tail", "tar", "tee", "test",
        "timeout", "touch", "tr", "true", "uname", "uniq", "unzip", "wc",
        "wget", "which", "xargs", "xxd", "yes", "zcat",
    )

    data class ToolInfo(val name: String, val available: Boolean, val path: String?)

    fun binDir(context: Context): File = File(context.filesDir, "tools/bin")

    fun libDir(context: Context): File = File(context.filesDir, "tools/lib")

    fun tmpDir(context: Context): File =
        File(File(context.filesDir, "gemini"), ".gemini/tmp/workspace")

    fun prepare(context: Context) {
        val bin = binDir(context)
        val lib = libDir(context)
        val tmp = tmpDir(context)
        mkdirs(bin)
        mkdirs(lib)
        mkdirs(tmp)
        val abi = Build.SUPPORTED_ABIS.firstOrNull { it in ABI_ASSETS } ?: "arm64-v8a"
        installAssets(context, abi, bin, lib)
        installWrappers(context, bin)
        setenv("PATH", "${bin.absolutePath}:/system/bin:/system/xbin:/vendor/bin:/product/bin")
        setenv("LD_LIBRARY_PATH", "${lib.absolutePath}:/system/lib64:/system/lib")
        setenv("TMPDIR", tmp.absolutePath)
        setenv("TMP", tmp.absolutePath)
        setenv("TEMP", tmp.absolutePath)
        setenv("SHELL", "/system/bin/sh")
        setenv("LANG", "C.UTF-8")
        setenv("LC_ALL", "C.UTF-8")
        setenv("GEMINI_TOOLS_BIN", bin.absolutePath)
        setenv("GEMINI_TOOLS_LIB", lib.absolutePath)
        setenv("GEMINI_TMPDIR", tmp.absolutePath)
        setenv("GEMINI_HOME", File(context.filesDir, "gemini").absolutePath)
        setenv("HOME", File(context.filesDir, "home").absolutePath)
    }

    fun setRuntimeEnv(port: Int, token: String) {
        setenv("GEMINI_NODE_PORT", port.toString())
        setenv("GEMINI_NODE_TOKEN", token)
    }

    fun status(context: Context): List<ToolInfo> {
        val bin = binDir(context)
        val names = listOf(
            "sh", "busybox", "unzip", "tar", "gzip", "grep", "sed", "awk", "find",
            "make", "node", "geminix", "logcat", "dumpsys", "pm", "am", "getprop",
            "python3", "git", "cmake", "ninja", "clang",
        )
        return names.map { name ->
            val path = when (name) {
                "sh", "logcat", "dumpsys", "pm", "am", "getprop" -> "/system/bin/$name"
                else -> File(bin, name).absolutePath
            }
            ToolInfo(name, File(path).exists(), path.takeIf { File(it).exists() })
        }
    }

    private fun installAssets(context: Context, abi: String, bin: File, lib: File) {
        val marker = File(bin, ".tools-${BuildConfig.VERSION_CODE}")
        if (marker.isFile && File(bin, "busybox").isFile && File(bin, "make").isFile) {
            return
        }
        val assetDir = "$ASSET_ROOT/$abi"
        copyAsset(context, "$assetDir/busybox", File(bin, "busybox"))
        copyAsset(context, "$assetDir/make", File(bin, "make"))
        copyAsset(context, "$assetDir/libbusybox.so", File(lib, "libbusybox.so.1.38.0"))
        copyAsset(context, "$assetDir/libandroid-selinux.so", File(lib, "libandroid-selinux.so"))
        copyAsset(context, "$assetDir/libpcre2-8.so", File(lib, "libpcre2-8.so"))
        File(bin, "busybox").setExecutable(true, false)
        File(bin, "make").setExecutable(true, false)
        try {
            marker.writeText("ok")
        } catch (error: IOException) {
            Log.w(TAG, "Could not write tool marker", error)
        }
    }

    private fun installWrappers(context: Context, bin: File) {
        val busybox = File(bin, "busybox").absolutePath
        BUSYBOX_APPLETS.forEach { applet ->
            writeScript(
                File(bin, applet),
                "#!/system/bin/sh\nexec \"$busybox\" $applet \"\$@\"\n",
            )
        }
        writeScript(
            File(bin, "node"),
            """
            #!/system/bin/sh
            BIN="${'$'}{GEMINI_TOOLS_BIN:-${bin.absolutePath}}"
            PORT="${'$'}{GEMINI_NODE_PORT:-}"
            TOKEN="${'$'}{GEMINI_NODE_TOKEN:-}"
            if [ -z "${'$'}PORT" ]; then
              echo "node: Gemini runtime is not ready" >&2
              exit 127
            fi
            if [ "${'$'}1" = "-v" ] || [ "${'$'}1" = "--version" ]; then
              echo "node (Gemini embedded runtime)"
              exit 0
            fi
            if [ "${'$'}1" = "-e" ]; then
              shift
              CODE="${'$'}1"
              shift
            elif [ -n "${'$'}1" ]; then
              FILE="${'$'}1"
              shift
              if [ ! -f "${'$'}FILE" ]; then
                echo "node: cannot open ${'$'}FILE" >&2
                exit 1
              fi
              CODE="${'$'}(cat "${'$'}FILE")"
            else
              CODE="${'$'}(cat)"
            fi
            BODY="${'$'}(mktemp)"
            printf '%s' "${'$'}CODE" > "${'$'}BODY"
            "${'$'}BIN/busybox" wget -q -O - --post-file="${'$'}BODY" \
              "http://127.0.0.1:${'$'}PORT/tool/node?token=${'$'}TOKEN"
            RC=${'$'}?
            rm -f "${'$'}BODY"
            exit ${'$'}RC
            """.trimIndent() + "\n",
        )
        listOf("jszip.min.js", "zip.js").forEach { name ->
            try {
                context.assets.open("$ASSET_ROOT/$name").use { input ->
                    FileOutputStream(File(bin, name)).use { output -> copy(input, output) }
                }
            } catch (error: IOException) {
                Log.w(TAG, "Could not install $name", error)
            }
        }
        writeScript(
            File(bin, "zip"),
            "#!/system/bin/sh\nBIN=\"\${GEMINI_TOOLS_BIN:-${bin.absolutePath}}\"\nCODE=\"\$(cat \"\$BIN/zip.js\")\"\nCODE=\"process.env.ZIP_ARGS = \\\"\$*\\\"; process.env.ZIP_CWD = \\\"\$PWD\\\"; \$CODE\"\nexec \"\$BIN/node\" -e \"\$CODE\"\n",
        )
        setenv("GEMINI_JSZIP", File(bin, "jszip.min.js").absolutePath)
        val geminix = File(bin, "geminix")
        try {
            context.assets.open("$ASSET_ROOT/geminix.sh").use { input ->
                FileOutputStream(geminix).use { output -> copy(input, output) }
            }
            geminix.setExecutable(true, false)
        } catch (error: IOException) {
            Log.w(TAG, "Could not install geminix", error)
        }
    }

    private fun writeScript(file: File, text: String) {
        try {
            file.writeText(text)
            file.setExecutable(true, false)
        } catch (error: IOException) {
            Log.w(TAG, "Could not write ${file.name}", error)
        }
    }

    private fun copyAsset(context: Context, asset: String, target: File) {
        context.assets.open(asset).use { input ->
            FileOutputStream(target).use { output -> copy(input, output) }
        }
    }

    private fun copy(input: InputStream, output: OutputStream) {
        val buffer = ByteArray(64 * 1024)
        var read: Int
        while (input.read(buffer).also { read = it } != -1) {
            output.write(buffer, 0, read)
        }
    }

    private fun mkdirs(dir: File) {
        if (!dir.isDirectory && !dir.mkdirs()) {
            Log.w(TAG, "Could not create ${dir.absolutePath}")
        }
    }

    private fun setenv(key: String, value: String) {
        try {
            Os.setenv(key, value, true)
        } catch (error: Exception) {
            Log.w(TAG, "Could not set $key", error)
        }
    }
}
