package dev.geminicli.android;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.compose.runtime.MutableState;
import androidx.compose.runtime.SnapshotStateKt;
import androidx.compose.ui.platform.ComposeView;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

public class MainActivity extends ComponentActivity implements UiActions {
    private static final String TAG = "GeminiAndroid";
    private static final String PREFS = "gemini_settings";
    private static final String PROJECT_ASSET = "nodejs-project";
    private static final Object RUNTIME_LOCK = new Object();
    private static final int REQ_IMPORT_FILE = 42;
    private static final int REQ_GOOGLE_SIGN_IN = 43;
    private static final int REQ_GITHUB_SIGN_IN = 44;
    private static final int REQ_SAVE_FILE = 45;

    private static boolean nodeStarted = false;
    private static int runtimePort = 0;
    private static String runtimeToken = null;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final MutableState<String> webPreviewUrl = SnapshotStateKt.mutableStateOf((String) null, SnapshotStateKt.structuralEqualityPolicy());
    private String pendingSavePath = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.parseColor("#131314"));
        getWindow().setNavigationBarColor(Color.parseColor("#131314"));

        ProfileStore.INSTANCE.load(this);
        GithubStore.INSTANCE.load(this);
        if (GoogleSessionStore.INSTANCE.isSignedIn(this)) {
            new Thread(() -> {
                try {
                    ChatBackup.INSTANCE.restoreCount(this);
                    ChatBackup.INSTANCE.backupNow(this);
                    mainHandler.post(() -> RuntimeState.INSTANCE.bumpHistory());
                } catch (Exception ignored) {
                    // retry on the next chat save or app launch
                }
            }, "gemini-chat-restore").start();
        }

        ComposeView composeView = new ComposeView(this);
        setContentView(composeView);
        UiHost.install(composeView, this);

        synchronized (RUNTIME_LOCK) {
            if (nodeStarted && runtimeToken != null && runtimePort > 0) {
                RuntimeState.INSTANCE.setRuntime(runtimePort, runtimeToken);
                return;
            }
            nodeStarted = true;
        }

        new Thread(this::bootRuntime, "gemini-bootstrap").start();
    }

    @Override
    protected void onResume() {
        super.onResume();
        boolean wasConnected = GithubStore.INSTANCE.getConnected();
        GithubStore.INSTANCE.load(this);
        GithubStore.INSTANCE.refreshInBackground(this);
        if (wasConnected != GithubStore.INSTANCE.getConnected()) {
            RuntimeState.INSTANCE.bumpHistory();
        }
    }

    private void bootRuntime() {
        try {
            // Loading libnode takes seconds on slow devices; keep it off the UI thread.
            NodeRunner.setExitListener(code -> mainHandler.post(() ->
                    RuntimeState.INSTANCE.setError(
                            "The Gemini CLI runtime stopped (code " + code + ").")));
            ToolEnvironment.INSTANCE.prepare(this);
            File files = getFilesDir();
            File project = new File(files, PROJECT_ASSET);
            syncProject(project);
            File mainScript = new File(project, "bootstrap.js");
            Log.i(TAG, "Runtime script: " + mainScript + " file=" + mainScript.isFile()
                    + " length=" + mainScript.length());

            File workspace = new File(files, "workspace");
            File home = new File(files, "home");
            File geminiHome = new File(files, "gemini");
            File tmp = new File(geminiHome, ".gemini/tmp/workspace");
            mkdirs(workspace);
            mkdirs(home);
            mkdirs(geminiHome);
            mkdirs(tmp);
            writeAgentGuide(workspace);

            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiKey = prefs.getString("apiKey", "");
            String model = prefs.getString("model", SettingsStore.DEFAULT_MODEL);
            String approvalMode = prefs.getString("approvalMode", "default");

            int port = findFreePort();
            String token = randomToken();
            ToolEnvironment.INSTANCE.setRuntimeEnv(port, token);
            writeConfig(project, port, token, workspace, home, geminiHome, tmp,
                    apiKey, model, approvalMode);

            synchronized (RUNTIME_LOCK) {
                runtimePort = port;
                runtimeToken = token;
            }

            String bootstrap = readAssetText(getAssets(), PROJECT_ASSET + "/bootstrap.js");
            String[] nodeArgs = new String[]{"node", "--max-old-space-size=768", "-e",
                    bootstrap, project.getAbsolutePath()};
            Thread runtime = new Thread(() -> NodeRunner.startNode(nodeArgs), "gemini-node");
            runtime.start();

            if (waitForServer(port, 90000)) {
                runOnUiThread(() -> RuntimeState.INSTANCE.setRuntime(port, token));
            } else {
                runOnUiThread(() -> RuntimeState.INSTANCE.setError(
                        "The Gemini CLI runtime did not start in time."));
            }
        } catch (Throwable error) {
            Log.e(TAG, "Failed to start runtime", error);
            String message = error.getMessage() == null ? "Unknown error" : error.getMessage();
            runOnUiThread(() -> RuntimeState.INSTANCE.setError(message));
        }
    }

    private void writeAgentGuide(File workspace) {
        File guide = new File(workspace, "GEMINI.md");
        if (guide.isFile()) return;
        try (FileOutputStream out = new FileOutputStream(guide)) {
            out.write(readAssetText(getAssets(), "tools/agent-guide.md")
                    .getBytes(StandardCharsets.UTF_8));
        } catch (IOException error) {
            Log.w(TAG, "Could not write GEMINI.md", error);
        }
    }

    private void syncProject(File project) throws IOException {
        String marker = readMarker(project);
        String expected = BuildConfig.VERSION_NAME + ":" + BuildConfig.VERSION_CODE;
        if (expected.equals(marker) && criticalAssetsPresent(project)) {
            return;
        }
        deleteRecursively(project);
        mkdirs(project);
        copyAssetTree(getAssets(), PROJECT_ASSET, project);
        copyAssetFile(getAssets(), PROJECT_ASSET + "/bootstrap.js",
                new File(project, "bootstrap.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/main.js",
                new File(project, "main.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/intl-shim.js",
                new File(project, "intl-shim.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/chat-worker.js",
                new File(project, "chat-worker.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/rustbucket-chat-worker.js",
                new File(project, "rustbucket-chat-worker.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/rustbucket-tools.js",
                new File(project, "rustbucket-tools.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/rustbucket-extra-tools.js",
                new File(project, "rustbucket-extra-tools.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/rustbucket-search.js",
                new File(project, "rustbucket-search.js"));
        copyAssetFile(getAssets(), PROJECT_ASSET + "/rustbucket-media.js",
                new File(project, "rustbucket-media.js"));
        writeText(new File(project, ".bundle-version"), expected);
    }

    private static boolean criticalAssetsPresent(File project) {
        return isFile(new File(project, "bootstrap.js"), 500)
                && isFile(new File(project, "main.js"), 1000)
                && isFile(new File(project, "intl-shim.js"), 1000)
                && isFile(new File(project, "chat-worker.js"), 1000)
                && isFile(new File(project, "rustbucket-chat-worker.js"), 1000)
                && isFile(new File(project, "rustbucket-tools.js"), 1000)
                && isFile(new File(project, "rustbucket-extra-tools.js"), 1000)
                && isFile(new File(project, "rustbucket-search.js"), 1000)
                && isFile(new File(project, "rustbucket-media.js"), 1000)
                && isFile(new File(project, "bundle/gemini.js"), 1000);
    }

    private static boolean isFile(File file, long minimumLength) {
        return file.isFile() && file.length() >= minimumLength;
    }

    private static String readAssetText(AssetManager assets, String assetPath)
            throws IOException {
        try (InputStream in = new BufferedInputStream(assets.open(assetPath));
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            copy(in, out);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static void copyAssetFile(AssetManager assets, String assetPath, File target)
            throws IOException {
        deleteRecursively(target);
        File parent = target.getParentFile();
        if (parent != null) {
            mkdirs(parent);
        }
        try (InputStream in = new BufferedInputStream(assets.open(assetPath));
             OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
            copy(in, out);
        }
    }

    private static String readMarker(File project) {
        File marker = new File(project, ".bundle-version");
        if (!marker.isFile()) {
            return "";
        }
        try (FileInputStream in = new FileInputStream(marker)) {
            byte[] data = new byte[(int) marker.length()];
            int read = in.read(data);
            return read > 0 ? new String(data, 0, read, StandardCharsets.UTF_8) : "";
        } catch (IOException error) {
            return "";
        }
    }

    private void writeConfig(File project, int port, String token, File workspace, File home,
                             File geminiHome, File tmp, String apiKey, String model,
                             String approvalMode) throws IOException, org.json.JSONException {
        JSONObject config = new JSONObject();
        config.put("port", port);
        config.put("token", token);
        config.put("workspace", workspace.getAbsolutePath());
        config.put("home", home.getAbsolutePath());
        config.put("geminiHome", geminiHome.getAbsolutePath());
        config.put("tmp", tmp.getAbsolutePath());
        config.put("cache", tmp.getAbsolutePath());
        config.put("path", ToolEnvironment.INSTANCE.binDir(this).getAbsolutePath()
                + ":/system/bin:/system/xbin:/vendor/bin:/product/bin");
        config.put("tools", ToolEnvironment.INSTANCE.binDir(this).getAbsolutePath());
        config.put("apiKey", apiKey);
        config.put("model", model);
        config.put("approvalMode", approvalMode);
        config.put("version", BuildConfig.VERSION_NAME);
        writeText(new File(project, "config.json"), config.toString());
    }

    private static void writeText(File file, String text) throws IOException {
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(file))) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void mkdirs(File dir) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Could not create " + dir);
        }
    }

    private static void deleteRecursively(File file) {
        if (!file.exists()) {
            return;
        }
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursively(child);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private static void copyAssetTree(AssetManager assets, String assetPath, File target)
            throws IOException {
        String[] children = assets.list(assetPath);
        if (children == null || children.length == 0) {
            try (InputStream in = new BufferedInputStream(assets.open(assetPath));
                 OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
                copy(in, out);
            }
            return;
        }
        mkdirs(target);
        for (String child : children) {
            copyAssetTree(assets, assetPath + "/" + child, new File(target, child));
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
    }

    private static int findFreePort() throws IOException {
        try (ServerSocket socket = new ServerSocket(0)) {
            socket.setReuseAddress(true);
            return socket.getLocalPort();
        }
    }

    private static String randomToken() {
        byte[] bytes = new byte[24];
        new SecureRandom().nextBytes(bytes);
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) {
            builder.append(String.format("%02x", value));
        }
        return builder.toString();
    }

    private static boolean waitForServer(int port, long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline) {
            HttpURLConnection connection = null;
            try {
                URL url = new URL("http://127.0.0.1:" + port + "/health");
                connection = (HttpURLConnection) url.openConnection();
                connection.setConnectTimeout(1000);
                connection.setReadTimeout(1000);
                connection.setUseCaches(false);
                if (connection.getResponseCode() == 200) {
                    return true;
                }
            } catch (IOException ignored) {
                // server not ready yet
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
            try {
                Thread.sleep(200);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (isFinishing()) {
            Process.killProcess(Process.myPid());
        }
    }

    private void openExternal(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void importFile() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        try {
            startActivityForResult(intent, REQ_IMPORT_FILE);
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, "No file picker available", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_IMPORT_FILE && resultCode == RESULT_OK && data != null) {
            Uri uri = data.getData();
            if (uri != null) {
                importUri(uri);
            }
        }
        if (requestCode == REQ_GOOGLE_SIGN_IN && resultCode == RESULT_OK && data != null) {
            String email = data.getStringExtra(GoogleAuthActivity.EXTRA_EMAIL);
            String name = data.getStringExtra(GoogleAuthActivity.EXTRA_NAME);
            String picture = data.getStringExtra(GoogleAuthActivity.EXTRA_PICTURE);
            ProfileStore.INSTANCE.save(this,
                    email == null ? "" : email,
                    name == null ? "" : name,
                    picture == null ? "" : picture);
            GoogleSessionStore.INSTANCE.save(
                    this,
                    email == null ? "" : email,
                    data.getStringExtra(GoogleAuthActivity.EXTRA_ACCESS_TOKEN),
                    data.getStringExtra(GoogleAuthActivity.EXTRA_REFRESH_TOKEN),
                    data.getLongExtra(GoogleAuthActivity.EXTRA_EXPIRES_AT, 0L));
            Toast.makeText(this, "Signed in · restoring account", Toast.LENGTH_SHORT).show();
            new Thread(() -> {
                try {
                    int count = ChatBackup.INSTANCE.restoreCount(this);
                    ChatBackup.INSTANCE.backupNow(this);
                    GithubStore.INSTANCE.load(this);
                    mainHandler.post(() -> {
                        RuntimeState.INSTANCE.bumpHistory();
                        RuntimeState.INSTANCE.updateBackupMessage(
                                GithubStore.INSTANCE.getConnected()
                                        ? "Account ready · GitHub linked · " + count + " chats"
                                        : "Chat backup ready · " + count + " account chats");
                    });
                } catch (Exception error) {
                    mainHandler.post(() -> RuntimeState.INSTANCE.updateBackupMessage(
                            "Signed in. Chat backup will retry when Drive is available."));
                }
            }, "gemini-chat-restore").start();
        }
        if (requestCode == REQ_GITHUB_SIGN_IN && resultCode == RESULT_OK) {
            GithubStore.INSTANCE.load(this);
            if (GoogleSessionStore.INSTANCE.isSignedIn(this)) {
                ChatBackup.INSTANCE.schedule(this);
            }
            RuntimeState.INSTANCE.bumpHistory();
            Toast.makeText(this, "GitHub connected", Toast.LENGTH_SHORT).show();
        }
        if (requestCode == REQ_SAVE_FILE && resultCode == RESULT_OK && data != null) {
            Uri target = data.getData();
            String path = pendingSavePath;
            pendingSavePath = null;
            if (target != null && path != null) {
                new Thread(() -> copyToUri(new File(path), target), "gemini-save-file").start();
            }
        }
    }

    private void importUri(Uri uri) {
        final ContentResolver resolver = getContentResolver();
        String name = null;
        try (Cursor cursor = resolver.query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    name = cursor.getString(index);
                }
            }
        } catch (Exception error) {
            Log.w(TAG, "Could not read file name", error);
        }
        if (name == null || name.trim().isEmpty()) {
            name = "imported-file";
        }
        name = name.replaceAll("[^A-Za-z0-9._-]", "_");
        String active = SettingsStore.INSTANCE.activeWorkspace(this);
        final File workspace = active == null || active.isEmpty()
                ? new File(getFilesDir(), "workspace")
                : new File(active);
        if (!workspace.exists() && !workspace.mkdirs()) {
            Toast.makeText(this, "Could not create workspace", Toast.LENGTH_SHORT).show();
            return;
        }
        String base = name;
        String extension = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            base = name.substring(0, dot);
            extension = name.substring(dot);
        }
        File candidate = new File(workspace, name);
        int suffix = 1;
        while (candidate.exists()) {
            candidate = new File(workspace, base + "-" + suffix++ + extension);
        }
        final File destination = candidate;
        final String finalName = name;
        new Thread(() -> {
            try {
                InputStream raw = resolver.openInputStream(uri);
                if (raw == null) {
                    throw new IOException("Could not open input stream");
                }
                try (InputStream input = new BufferedInputStream(raw);
                     OutputStream output = new BufferedOutputStream(
                             new FileOutputStream(destination))) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        output.write(buffer, 0, read);
                    }
                    output.flush();
                }
                final String imported = destination.getName();
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(destination.getAbsolutePath(), options);
                final boolean image = options.outWidth > 0 && options.outHeight > 0;
                final Attachment attachment = new Attachment(
                        imported,
                        destination.getAbsolutePath(),
                        destination.length(),
                        true,
                        image,
                        options.outWidth,
                        options.outHeight,
                        "",
                        "");
                mainHandler.post(() -> {
                    RuntimeState.INSTANCE.setImportedFileName(imported);
                    RuntimeState.INSTANCE.addPendingAttachment(attachment);
                    Toast.makeText(MainActivity.this,
                            "Imported " + imported, Toast.LENGTH_SHORT).show();
                });
            } catch (Exception error) {
                Log.w(TAG, "Import failed", error);
                final String failedName = finalName;
                mainHandler.post(() -> {
                    RuntimeState.INSTANCE.addPendingAttachment(new Attachment(
                            failedName, "", 0L, false, false, 0, 0,
                            error.getMessage() == null ? "Import failed" : error.getMessage(),
                            ""));
                    Toast.makeText(MainActivity.this,
                            "Import failed: " + error.getMessage(), Toast.LENGTH_LONG).show();
                });
            }
        }, "gemini-import").start();
    }

    private void copyToUri(File source, Uri target) {
        try (InputStream input = new BufferedInputStream(new FileInputStream(source));
             OutputStream output = new BufferedOutputStream(
                     getContentResolver().openOutputStream(target))) {
            copy(input, output);
            mainHandler.post(() -> Toast.makeText(this,
                    "Saved " + source.getName(), Toast.LENGTH_SHORT).show());
        } catch (Exception error) {
            mainHandler.post(() -> Toast.makeText(this,
                    "Could not save file: " + error.getMessage(), Toast.LENGTH_LONG).show());
        }
    }

    @Override
    public void restartApp() {
        Intent intent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (intent != null) {
            intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
            int flags = PendingIntent.FLAG_CANCEL_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pending = PendingIntent.getActivity(this, 0, intent, flags);
            AlarmManager alarmManager = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                alarmManager.set(AlarmManager.RTC, System.currentTimeMillis() + 300, pending);
            }
        }
        finishAffinity();
        Process.killProcess(Process.myPid());
    }

    @Override
    public void exitApp() {
        finishAffinity();
        Process.killProcess(Process.myPid());
    }

    @Override
    public void startGoogleSignIn() {
        String clientId = SettingsStore.INSTANCE.googleClientId(this);
        if (clientId.isEmpty()) {
            Toast.makeText(this,
                    "Google sign-in is not configured in this build",
                    Toast.LENGTH_LONG).show();
            return;
        }
        Intent intent = new Intent(this, GoogleAuthActivity.class);
        intent.putExtra(GoogleAuthActivity.EXTRA_CLIENT_ID, clientId);
        intent.putExtra(GoogleAuthActivity.EXTRA_REDIRECT_URI,
                SettingsStore.INSTANCE.googleRedirectUri(this));
        startActivityForResult(intent, REQ_GOOGLE_SIGN_IN);
    }

    @Override
    public void startGithubSignIn() {
        startActivityForResult(new Intent(this, GithubAuthActivity.class), REQ_GITHUB_SIGN_IN);
    }

    @Override
    public void connectRepository() {
        if (!GithubStore.INSTANCE.getConnected()) {
            Toast.makeText(this, "Connect GitHub first", Toast.LENGTH_SHORT).show();
            return;
        }
        RepositoryWorkspace.INSTANCE.openPicker(this, GithubStore.INSTANCE.token(this));
    }

    @Override
    public void saveFile(String path) {
        if (path == null || path.isEmpty()) return;
        File file = new File(path);
        pendingSavePath = path;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeFor(file.getName()));
        intent.putExtra(Intent.EXTRA_TITLE, file.getName());
        try {
            startActivityForResult(intent, REQ_SAVE_FILE);
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, "No document provider available", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void previewFile(String path) {
        RuntimeState.INSTANCE.openPreview(path);
    }

    @Override
    public void answerQuestion(AgentQuestion question, String answer) {
        AgentQuestionStore.INSTANCE.answer(this, question, answer);
    }

    private static String mimeFor(String name) {
        String lower = name.toLowerCase();
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".xml")) return "application/xml";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mkv")) return "video/x-matroska";
        if (lower.endsWith(".avi")) return "video/x-msvideo";
        if (lower.endsWith(".mov")) return "video/quicktime";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".md") || lower.endsWith(".kt") || lower.endsWith(".java")
                || lower.endsWith(".js") || lower.endsWith(".ts") || lower.endsWith(".py")
                || lower.endsWith(".txt") || lower.endsWith(".log")) return "text/plain";
        return "application/octet-stream";
    }

    @Override
    public void signOut() {
        ChatBackup.INSTANCE.clearAccount(this);
        ProfileStore.INSTANCE.clear(this);
        GoogleSessionStore.INSTANCE.clear(this);
        GithubStore.INSTANCE.clear(this);
        SettingsStore.INSTANCE.setActiveWorkspace(this, "");
        RuntimeState.INSTANCE.bumpHistory();
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(null);
        cookies.flush();
        Toast.makeText(this, "Signed out", Toast.LENGTH_SHORT).show();
    }

    @Override
    public String getWebPreviewUrl() {
        return webPreviewUrl.getValue();
    }

    @Override
    public void webPreview(String url) {
        if (url == null || url.isEmpty()) {
            return;
        }
        String lower = url.toLowerCase();
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            webPreviewUrl.setValue(url);
        } else {
            openExternal(url);
        }
    }

    @Override
    public void closeWebPreview() {
        webPreviewUrl.setValue(null);
    }

    @Override
    public void openUrl(String url) {
        if (url == null) {
            return;
        }
        String lower = url.toLowerCase();
        if (lower.startsWith("http://") || lower.startsWith("https://")
                || lower.startsWith("mailto:")) {
            openExternal(url);
        }
    }

    @Override
    public void copyText(String text) {
        ClipboardManager clipboard =
                (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard != null && text != null) {
            clipboard.setPrimaryClip(ClipData.newPlainText("Gemini CLI", text));
        }
    }

    @Override
    public void shareText(String text) {
        if (text == null || text.isEmpty()) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_SEND);
        intent.setType("text/plain");
        intent.putExtra(Intent.EXTRA_TEXT, text);
        startActivity(Intent.createChooser(intent, "Share"));
    }

    @Override
    public String readClipboard() {
        ClipboardManager clipboard =
                (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard == null || !clipboard.hasPrimaryClip()) {
            return "";
        }
        ClipData clip = clipboard.getPrimaryClip();
        if (clip == null || clip.getItemCount() == 0) {
            return "";
        }
        CharSequence value = clip.getItemAt(0).coerceToText(this);
        return value == null ? "" : value.toString();
    }
}
