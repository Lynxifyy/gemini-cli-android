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

    private val CODEINTEL_COMMANDS = mapOf(
        "diagnose_code" to "diagnose",
        "codecheck" to "diagnose",
        "ast_query" to "ast",
        "incremental_verify" to "verify",
        "auto_bisect" to "bisect",
        "fuzz_harness" to "fuzz",
        "term_mux" to "term",
        "render_ui_snapshot" to "snapshot",
        "inspect_layout_hierarchy" to "hierarchy",
        "gen_asset_pipeline" to "asset",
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

    fun codeintelDir(context: Context): File = File(context.filesDir, "tools/codeintel")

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
        installCodeIntel(context)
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
        setenv("GEMINI_CODEINTEL_ROOT", codeintelDir(context).absolutePath)
        setenv("GEMINI_TMPDIR", tmp.absolutePath)
        setenv("GEMINI_HOME", File(context.filesDir, "gemini").absolutePath)
        setenv("GEMINI_PACKAGE", context.packageName)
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
            "make", "node", "geminix", "rustterm", "rustbucket", "rustbucket-cpp", "logcat", "dumpsys", "pm", "am", "getprop",
            "diagnose_code", "codecheck", "ast_query", "incremental_verify",
            "auto_bisect", "fuzz_harness", "term_mux", "render_ui_snapshot",
            "inspect_layout_hierarchy", "gen_asset_pipeline",
            "show_file", "show_image", "github",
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
        if (marker.isFile && File(bin, "busybox").isFile && File(bin, "make").isFile &&
            File(bin, "rustterm").isFile && File(bin, "rustbucket-native").isFile &&
            File(bin, "rustbucket-cpp").isFile
        ) {
            return
        }
        val assetDir = "$ASSET_ROOT/$abi"
        copyAsset(context, "$assetDir/busybox", File(bin, "busybox"))
        copyAsset(context, "$assetDir/make", File(bin, "make"))
        copyAsset(context, "$assetDir/rustterm", File(bin, "rustterm"))
        copyAsset(context, "$assetDir/rustbucket", File(bin, "rustbucket-native"))
        copyAsset(context, "$assetDir/rustbucket-cpp", File(bin, "rustbucket-cpp"))
        copyAsset(context, "$assetDir/libbusybox.so", File(lib, "libbusybox.so.1.38.0"))
        copyAsset(context, "$assetDir/libandroid-selinux.so", File(lib, "libandroid-selinux.so"))
        copyAsset(context, "$assetDir/libpcre2-8.so", File(lib, "libpcre2-8.so"))
        File(bin, "busybox").setExecutable(true, false)
        File(bin, "make").setExecutable(true, false)
        File(bin, "rustterm").setExecutable(true, false)
        File(bin, "rustbucket-native").setExecutable(true, false)
        File(bin, "rustbucket-cpp").setExecutable(true, false)
        try {
            marker.writeText("ok")
        } catch (error: IOException) {
            Log.w(TAG, "Could not write tool marker", error)
        }
    }

    private fun installCodeIntel(context: Context) {
        val target = codeintelDir(context)
        val marker = File(target, ".version-${BuildConfig.VERSION_CODE}")
        if (marker.isFile && File(target, "codeintel.js").isFile) return
        target.deleteRecursively()
        mkdirs(target)
        copyAssetTree(context, "$ASSET_ROOT/codeintel", target)
        try {
            marker.writeText("ok")
        } catch (error: IOException) {
            Log.w(TAG, "Could not write code-intel marker", error)
        }
    }

    private fun installCodeIntelWrappers(bin: File) {
        CODEINTEL_COMMANDS.forEach { (name, command) ->
            writeScript(
                File(bin, name),
                """
                #!/system/bin/sh
                BIN="${'$'}{GEMINI_TOOLS_BIN:-${bin.absolutePath}}"
                ROOT="${'$'}{GEMINI_CODEINTEL_ROOT:-${'$'}BIN/../codeintel}"
                ARGS="${'$'}(mktemp)"
                BODY="${'$'}(mktemp)"
                INPUT=""
                for arg in "${'$'}@"; do
                  [ "${'$'}arg" = "--stdin" ] && INPUT="${'$'}(mktemp)"
                done
                [ -n "${'$'}INPUT" ] && cat > "${'$'}INPUT"
                printf '%s\n' "${command}" "${'$'}@" > "${'$'}ARGS"
                printf "process.env.CODEINTEL_ARGS_FILE='%s'; process.env.CODEINTEL_CWD='%s'; process.env.GEMINI_CODEINTEL_ROOT='%s'; process.env.CODEINTEL_STDIN_FILE='%s';\n" "${'$'}ARGS" "${'$'}(pwd)" "${'$'}ROOT" "${'$'}INPUT" > "${'$'}BODY"
                cat "${'$'}ROOT/codeintel.js" >> "${'$'}BODY"
                "${'$'}BIN/node" "${'$'}BODY"
                RC=${'$'}?
                rm -f "${'$'}ARGS" "${'$'}BODY" "${'$'}INPUT"
                exit ${'$'}RC
                """.trimIndent() + "\n",
            )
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
            CHECK=0
            if [ "${'$'}1" = "--check" ]; then
              CHECK=1
              shift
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
            OUT="${'$'}(mktemp)"
            ARGS="${'$'}(mktemp)"
            printf '%s' "${'$'}CODE" > "${'$'}BODY"
            if [ -n "${'$'}FILE" ]; then
              printf '%s\n' "${'$'}FILE" "${'$'}@" > "${'$'}ARGS"
            else
              printf '%s\n' "${'$'}@" > "${'$'}ARGS"
            fi
            "${'$'}BIN/busybox" wget -q -O "${'$'}OUT" --post-file="${'$'}BODY" \
              "http://127.0.0.1:${'$'}PORT/tool/node?token=${'$'}TOKEN&check=${'$'}CHECK&cwd=${'$'}(pwd)&argsFile=${'$'}ARGS"
            RC=${'$'}?
            STATUS="${'$'}("${'$'}BIN/sed" -n 's/^__GEMINI_NODE_EXIT__://p' "${'$'}OUT" | tail -1)"
            "${'$'}BIN/sed" '/^__GEMINI_NODE_EXIT__:/d' "${'$'}OUT"
            rm -f "${'$'}BODY" "${'$'}OUT" "${'$'}ARGS"
            if [ -n "${'$'}STATUS" ]; then
              exit "${'$'}STATUS"
            fi
            exit ${'$'}RC
            """.trimIndent() + "\n",
        )
        listOf(
            "jszip.min.js" to "jszip.min.js",
            "zip.js" to "zip.js",
            "agent-tools.js" to "agent-tools.cjs",
            "github-tools.js" to "github-tools.cjs",
            "rustbucket-agent.js" to "rustbucket-agent.cjs",
        ).forEach { (asset, name) ->
            try {
                context.assets.open("$ASSET_ROOT/$asset").use { input ->
                    FileOutputStream(File(bin, name)).use { output -> copy(input, output) }
                }
            } catch (error: IOException) {
                Log.w(TAG, "Could not install $asset", error)
            }
        }
        writeScript(
            File(bin, "zip"),
            "#!/system/bin/sh\nBIN=\"\${GEMINI_TOOLS_BIN:-${bin.absolutePath}}\"\nCODE=\"\$(cat \"\$BIN/zip.js\")\"\nCODE=\"process.env.ZIP_ARGS = \\\"\$*\\\"; process.env.ZIP_CWD = \\\"\$(pwd)\\\"; \$CODE\"\nexec \"\$BIN/node\" -e \"\$CODE\"\n",
        )
        listOf(
            "tasklist" to "tasklist",
            "ask_question" to "ask",
            "game" to "game",
            "create_file" to "create",
            "show_file" to "showfile",
            "show_image" to "showimage",
        ).forEach { (name, command) ->
            writeScript(
                File(bin, name),
                "#!/system/bin/sh\nBIN=\"\${GEMINI_TOOLS_BIN:-${bin.absolutePath}}\"\nexport AGENT_CWD=\"\$(pwd)\"\nexec \"\$BIN/node\" \"\$BIN/agent-tools.cjs\" $command \"\$@\"\n",
            )
        }
        writeScript(
            File(bin, "rustbucket"),
            """
            #!/system/bin/sh
            BIN="${'$'}{GEMINI_TOOLS_BIN:-${bin.absolutePath}}"
            if [ -n "${'$'}{RUSTBUCKET_ACTIVE:-}" ]; then
              echo "Rustbucket is already running; nested Rustbucket calls are disabled." >&2
              exit 2
            fi
            case "${'$'}1" in
              ""|help|-h|--help|scan|review|fix|assist|task|version|credit)
                exec "${'$'}BIN/rustbucket-native" "${'$'}@"
                ;;
            esac
            exec "${'$'}BIN/rustbucket-native" "${'$'}@"
            """.trimIndent() + "\n",
        )
        writeScript(
            File(bin, "github"),
            "#!/system/bin/sh\nBIN=\"\${GEMINI_TOOLS_BIN:-${bin.absolutePath}}\"\nexport AGENT_CWD=\"\$(pwd)\"\nexec \"\$BIN/node\" \"\$BIN/github-tools.cjs\" \"\$@\"\n",
        )
        writeScript(
            File(bin, "mkzip"),
            "#!/system/bin/sh\nexec \"\${GEMINI_TOOLS_BIN:-${bin.absolutePath}}/zip\" \"\$@\"\n",
        )
        installCodeIntelWrappers(bin)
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

    private fun copyAssetTree(context: Context, asset: String, target: File) {
        val children = context.assets.list(asset).orEmpty()
        if (children.isEmpty()) {
            mkdirs(target.parentFile ?: target)
            copyAsset(context, asset, target)
            return
        }
        mkdirs(target)
        children.forEach { child ->
            copyAssetTree(context, "$asset/$child", File(target, child))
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
