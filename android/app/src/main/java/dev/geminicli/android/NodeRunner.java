package dev.geminicli.android;

/**
 * Owns the embedded Node.js runtime.
 *
 * nodejs-mobile links Node as a shared library; {@link #startNode(String[])}
 * blocks until the runtime exits, so callers must run it on a background
 * thread. Node can only be started once per process.
 */
public final class NodeRunner {
    public interface ExitListener {
        void onNodeExit(int code);
    }

    private static volatile ExitListener exitListener;

    static {
        System.loadLibrary("node");
        System.loadLibrary("gemini_node");
    }

    private NodeRunner() {
    }

    public static void setExitListener(ExitListener listener) {
        exitListener = listener;
    }

    /** Called from native code when the Node event loop returns. */
    @SuppressWarnings("unused")
    public static void onNodeExit(int code) {
        ExitListener listener = exitListener;
        if (listener != null) {
            listener.onNodeExit(code);
        }
    }

    public static native int startNode(String[] arguments);
}
