package lane.junit;

import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.Modifier;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Runs tests with the JUnit of the project and tells Lane about each of them over a socket.
 * Lane connects to the port this prints and sends one message with a line for each thing to run: kind (4 or 5), class and method, parted by tabs.
 * Written for Java 8, because it runs in the Java of the project.
 */
public final class Runner {
    /** One line of what is to be run; an empty method means the whole class. */
    static final class Pick {
        final Class<?> type;
        final String method;
        Pick(Class<?> type, String method) { this.type = type; this.method = method; }
    }

    private final OutputStream to;
    private boolean bad;

    private Runner(OutputStream to) { this.to = to; }

    public static void main(String[] args) throws Exception {
        int code = 2;
        try (ServerSocket door = new ServerSocket(0, 1, InetAddress.getByAddress(new byte[] {127, 0, 0, 1}))) {
            door.setSoTimeout(60_000);
            System.out.println("Lane JUnit: " + door.getLocalPort() + ";");
            try (Socket s = door.accept()) {
                Runner r = new Runner(new BufferedOutputStream(s.getOutputStream()));
                r.run(read(new DataInputStream(s.getInputStream())));
                code = r.bad ? 1 : 0;
                s.shutdownOutput();
            }
        }
        System.out.flush();
        // Threads that the tests left behind must not keep it alive.
        System.exit(code);
    }

    private static String read(DataInputStream from) throws IOException {
        StringBuilder head = new StringBuilder();
        while (head.indexOf("\r\n\r\n") < 0) {
            int c = from.read();
            if (c < 0 || head.length() > 8192) throw new IOException("no message");
            head.append((char) c);
        }
        byte[] body = new byte[Integer.parseInt(head.substring(head.indexOf(":") + 1).trim())];
        from.readFully(body);
        return new String(body, StandardCharsets.UTF_8);
    }

    private void run(String text) {
        long from = System.currentTimeMillis();
        List<Pick> four = new ArrayList<>(), five = new ArrayList<>();
        ClassLoader loader = Thread.currentThread().getContextClassLoader();
        for (String line : text.split("\n")) {
            String[] p = line.trim().split("\t");
            if (p.length < 2) continue;
            try {
                Class<?> c = Class.forName(p[1], false, loader);
                // Only its subclasses can be run.
                if (Modifier.isAbstract(c.getModifiers())) continue;
                (p[0].equals("4") ? four : five).add(new Pick(c, p.length > 2 ? p[2] : ""));
            } catch (Throwable e) { broken(p[1], e); }
        }
        if (!five.isEmpty()) group("JUnit 5", () -> {
            if (has(loader, "org.junit.platform.launcher.core.LauncherFactory")) Five.run(five, this); else Bare.run(five, this);
        });
        if (!four.isEmpty()) group("JUnit 4", () -> Four.run(four, this));
        send("done", "ms", String.valueOf(System.currentTimeMillis() - from));
    }
    private interface Work { void run() throws Throwable; }
    private void group(String name, Work work) { try { work.run(); } catch (Throwable e) { broken(name, e); } }
    private static boolean has(ClassLoader loader, String name) { try { Class.forName(name, false, loader); return true; } catch (Throwable e) { return false; } }

    /** Something that could not even be started. */
    private void broken(String name, Throwable e) {
        String id = "broken:" + name;
        add(id, "", name, true, name.startsWith("JUnit ") ? "" : name, "");
        end(id, "error", 0, e);
    }
    void add(String id, String parent, String name, boolean suite, String type, String method) { send("add", "id", id, "parent", parent, "name", name, "suite", suite ? "1" : "", "type", type, "method", method); }
    void start(String id) { send("start", "id", id); }
    void pass(String id, long ms) { end(id, "ok", ms, null); }
    void skip(String id, String why) { send("end", "id", id, "result", "skip", "ms", "0", "message", why == null ? "" : why, "trace", ""); }
    /** What a test asserts and does not hold is a failure; everything else thrown is an error. */
    void fail(String id, long ms, Throwable e) { end(id, e instanceof AssertionError ? "fail" : "error", ms, e); }
    private void end(String id, String result, long ms, Throwable e) {
        String trace = "", message = "";
        if (e != null) {
            bad = true;
            StringWriter w = new StringWriter();
            try { e.printStackTrace(new PrintWriter(w, true)); } catch (RuntimeException x) { w.write(e.getClass().getName()); }
            trace = w.toString();
            if (trace.length() > 60_000) trace = trace.substring(0, 60_000) + "\n...";
            String m; try { m = e.getMessage(); } catch (RuntimeException x) { m = null; }
            message = e.getClass().getName() + (m == null ? "" : ": " + (m.length() > 20_000 ? m.substring(0, 20_000) + "..." : m));
        }
        send("end", "id", id, "result", result, "ms", String.valueOf(ms), "message", message, "trace", trace);
    }

    private synchronized void send(String event, String... pairs) {
        StringBuilder b = new StringBuilder("{\"event\":\"").append(event).append('"');
        for (int i = 0; i < pairs.length; i += 2) { b.append(",\"").append(pairs[i]).append("\":\""); escape(b, pairs[i + 1]); b.append('"'); }
        byte[] body = b.append('}').toString().getBytes(StandardCharsets.US_ASCII);
        try {
            to.write(("Content-Length: " + body.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            to.write(body);
            to.flush();
        } catch (IOException e) {
            // Lane went away: nobody waits for the rest.
            Runtime.getRuntime().halt(3);
        }
    }
    private static void escape(StringBuilder b, String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < ' ' || c > '~') b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
    }
}
