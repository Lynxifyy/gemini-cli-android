package dev.geminicli.android;

import android.app.Activity;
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
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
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

public class MainActivity extends Activity {
    private static final String TAG = "GeminiAndroid";
    private static final String PREFS = "gemini_settings";
    private static final String PROJECT_ASSET = "nodejs-project";
    private static final Object RUNTIME_LOCK = new Object();
    private static final int REQ_IMPORT_FILE = 42;

    private static boolean nodeStarted = false;
    private static int runtimePort = 0;
    private static String runtimeToken = null;

    private WebView webView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.parseColor("#0E1116"));
        getWindow().setNavigationBarColor(Color.parseColor("#0E1116"));

        webView = findViewById(R.id.webview);
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        configureWebView();

        NodeRunner.setExitListener(code -> mainHandler.post(() -> {
            Log.i(TAG, "Node exited with code " + code);
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.__onNodeExit && window.__onNodeExit(" + code + ")", null);
            }
        }));

        synchronized (RUNTIME_LOCK) {
            if (nodeStarted && runtimeToken != null && runtimePort > 0) {
                loadUi(runtimePort, runtimeToken);
                return;
            }
            nodeStarted = true;
        }

        Thread starter = new Thread(this::bootRuntime, "gemini-bootstrap");
        starter.start();
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(false);
        settings.setLoadWithOverviewMode(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        webView.setBackgroundColor(Color.parseColor("#0E1116"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                Log.d(TAG, "console: " + message.message() + " (" + message.sourceId() + ":"
                        + message.lineNumber() + ")");
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl().toString());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(url);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                Log.w(TAG, "webview error: " + error.getDescription());
            }
        });
    }

    private boolean handleUrl(String url) {
        if (url == null) {
            return true;
        }
        if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")) {
            return false;
        }
        String lower = url.toLowerCase();
        if (!lower.startsWith("http://") && !lower.startsWith("https://")
                && !lower.startsWith("mailto:")) {
            return true;
        }
        openExternal(url);
        return true;
    }

    private void bootRuntime() {
        try {
            File files = getFilesDir();
            File project = new File(files, PROJECT_ASSET);
            syncProject(project);

            File workspace = new File(files, "workspace");
            File home = new File(files, "home");
            File geminiHome = new File(files, "gemini");
            File tmp = new File(getCacheDir(), "tmp");
            mkdirs(workspace);
            mkdirs(home);
            mkdirs(geminiHome);
            mkdirs(tmp);

            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiKey = prefs.getString("apiKey", "");
            String model = prefs.getString("model", "gemini-3.5-flash-lite");
            String approvalMode = prefs.getString("approvalMode", "default");

            int port = findFreePort();
            String token = randomToken();
            writeConfig(project, port, token, workspace, home, geminiHome, tmp,
                    apiKey, model, approvalMode);

            synchronized (RUNTIME_LOCK) {
                runtimePort = port;
                runtimeToken = token;
            }

            String[] nodeArgs = new String[]{"node", "--max-old-space-size=768",
                    new File(project, "main.js").getAbsolutePath()};
            Thread runtime = new Thread(() -> NodeRunner.startNode(nodeArgs), "gemini-node");
            runtime.start();

            if (waitForServer(port, 45000)) {
                runOnUiThread(() -> loadUi(port, token));
            } else {
                runOnUiThread(() -> showFatal("The Gemini CLI runtime did not start in time."));
            }
        } catch (Throwable error) {
            Log.e(TAG, "Failed to start runtime", error);
            runOnUiThread(() -> showFatal(error.getMessage()));
        }
    }

    private void loadUi(int port, String token) {
        String url = "http://127.0.0.1:" + port + "/?token=" + Uri.encode(token);
        webView.loadUrl(url);
    }

    private void showFatal(String message) {
        String body = message == null ? "Unknown error" : message;
        String html = "<!doctype html><meta name=viewport content='width=device-width'>"
                + "<body style='margin:0;background:#0e1116;color:#e6edf3;font-family:sans-serif;"
                + "display:flex;align-items:center;justify-content:center;height:100vh;text-align:center;padding:24px'>"
                + "<div><div style='font-size:34px;margin-bottom:12px'>\u2726</div>"
                + "<div style='font-size:16px;font-weight:600;margin-bottom:8px'>Gemini CLI could not start</div>"
                + "<div style='color:#8b98a9;font-size:13px;line-height:1.5;word-break:break-word'>"
                + body.replace("<", "&lt;") + "</div></div></body>";
        webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void syncProject(File project) throws IOException {
        String marker = readMarker(project);
        String expected = BuildConfig.VERSION_NAME + ":" + BuildConfig.VERSION_CODE;
        if (expected.equals(marker)) {
            return;
        }
        deleteRecursively(project);
        mkdirs(project);
        copyAssetTree(getAssets(), PROJECT_ASSET, project);
        writeText(new File(project, ".bundle-version"), expected);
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
                             String approvalMode) throws IOException, JSONException {
        JSONObject config = new JSONObject();
        config.put("port", port);
        config.put("token", token);
        config.put("workspace", workspace.getAbsolutePath());
        config.put("home", home.getAbsolutePath());
        config.put("geminiHome", geminiHome.getAbsolutePath());
        config.put("tmp", tmp.getAbsolutePath());
        config.put("cache", tmp.getAbsolutePath());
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
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "window.__handleBack ? window.__handleBack() : false",
                value -> {
                    if (!"true".equals(value)) {
                        moveTaskToBack(true);
                    }
                });
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidBridge");
            webView.setWebChromeClient(null);
            webView.destroy();
            webView = null;
        }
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

    private void importFile() {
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
    }

    private void importUri(Uri uri) {
        final ContentResolver resolver = getContentResolver();
        String name = null;
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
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
        final File workspace = new File(getFilesDir(), "workspace");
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
        new Thread(() -> {
            try {
                InputStream raw = resolver.openInputStream(uri);
                if (raw == null) {
                    throw new IOException("Could not open input stream");
                }
                try (InputStream input = new BufferedInputStream(raw);
                     OutputStream output = new BufferedOutputStream(new FileOutputStream(destination))) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        output.write(buffer, 0, read);
                    }
                    output.flush();
                }
                final String imported = destination.getName();
                mainHandler.post(() -> {
                    Toast.makeText(MainActivity.this, "Imported " + imported, Toast.LENGTH_SHORT).show();
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__onFileImported && window.__onFileImported("
                                        + JSONObject.quote(imported) + ")", null);
                    }
                });
            } catch (Exception error) {
                Log.w(TAG, "Import failed", error);
                mainHandler.post(() -> Toast.makeText(MainActivity.this,
                        "Import failed: " + error.getMessage(), Toast.LENGTH_LONG).show());
            }
        }, "gemini-import").start();
    }

    private void restartApp() {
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

    private void exitApp() {
        finishAffinity();
        Process.killProcess(Process.myPid());
    }

    private final class Bridge {
        @JavascriptInterface
        public void copy(String text) {
            ClipboardManager clipboard =
                    (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null && text != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText("Gemini CLI", text));
            }
        }

        @JavascriptInterface
        public String getClipboard() {
            ClipboardManager clipboard =
                    (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null || !clipboard.hasPrimaryClip()) {
                return "";
            }
            ClipData clip = clipboard.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) {
                return "";
            }
            CharSequence value = clip.getItemAt(0).coerceToText(MainActivity.this);
            return value == null ? "" : value.toString();
        }

        @JavascriptInterface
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

        @JavascriptInterface
        public String getSettings() {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            try {
                JSONObject json = new JSONObject();
                json.put("apiKey", prefs.getString("apiKey", ""));
                json.put("model", prefs.getString("model", ""));
                json.put("approvalMode", prefs.getString("approvalMode", "default"));
                return json.toString();
            } catch (Exception error) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void saveSettings(String payload) {
            try {
                JSONObject json = new JSONObject(payload == null ? "{}" : payload);
                SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                prefs.edit()
                        .putString("apiKey", json.optString("apiKey", ""))
                        .putString("model", json.optString("model", ""))
                        .putString("approvalMode", json.optString("approvalMode", "default"))
                        .apply();
            } catch (Exception error) {
                Log.w(TAG, "Bad settings payload", error);
            }
        }

        @JavascriptInterface
        public void importFile() {
            runOnUiThread(MainActivity.this::importFile);
        }

        @JavascriptInterface
        public void restartApp() {
            MainActivity.this.restartApp();
        }

        @JavascriptInterface
        public void exitApp() {
            MainActivity.this.exitApp();
        }

        @JavascriptInterface
        public String getVersion() {
            return BuildConfig.VERSION_NAME;
        }

        @JavascriptInterface
        public void toast(String message) {
            Toast.makeText(MainActivity.this, message == null ? "" : message,
                    Toast.LENGTH_SHORT).show();
        }
    }
}
