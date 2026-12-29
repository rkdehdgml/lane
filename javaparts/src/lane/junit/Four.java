package lane.junit;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.runner.Description;
import org.junit.runner.JUnitCore;
import org.junit.runner.Request;
import org.junit.runner.manipulation.Filter;
import org.junit.runner.notification.Failure;
import org.junit.runner.notification.RunListener;

/** JUnit 4, and the TestCase classes of JUnit 3. */
final class Four extends RunListener {
    private static final class State { long from; boolean over; }
    private final Runner out;
    private final Map<Description, String> ids = new HashMap<>();
    private final Map<String, State> states = new HashMap<>();
    private int last;

    private Four(Runner out) { this.out = out; }

    static void run(List<Runner.Pick> picks, Runner out) {
        // Several methods of one class are one run of that class.
        Map<Class<?>, List<String>> byType = new java.util.LinkedHashMap<>();
        for (Runner.Pick p : picks) byType.computeIfAbsent(p.type, t -> new ArrayList<>()).add(p.method);
        for (Map.Entry<Class<?>, List<String>> e : byType.entrySet()) {
            Request r = Request.aClass(e.getKey());
            List<String> names = e.getValue();
            if (!names.contains("")) r = r.filterWith(new Filter() {
                @Override public boolean shouldRun(Description d) {
                    if (!d.isTest()) { for (Description c : d.getChildren()) if (shouldRun(c)) return true; return false; }
                    String m = d.getMethodName();
                    for (String n : names) if (m != null && (m.equals(n) || m.startsWith(n + "["))) return true;
                    return false;
                }
                @Override public String describe() { return names.toString(); }
            });
            Four f = new Four(out);
            f.tell(r.getRunner().getDescription(), "");
            JUnitCore core = new JUnitCore();
            core.addListener(f);
            core.run(r);
        }
    }

    private String tell(Description d, String parent) {
        String id = "4:" + System.identityHashCode(this) + ":" + ++last;
        ids.put(d, id);
        states.put(id, new State());
        String method = d.isTest() && d.getMethodName() != null ? d.getMethodName().replaceAll("\\[.*", "") : "", type = d.getClassName() == null ? "" : d.getClassName();
        out.add(id, parent, d.isTest() && d.getMethodName() != null ? d.getMethodName() + "()" : simple(d.getDisplayName()), !d.isTest(), type, method);
        for (Description c : d.getChildren()) tell(c, id);
        return id;
    }
    private static String simple(String name) { return name.matches("[\\w.$\\p{L}]+") ? name.substring(name.lastIndexOf('.') + 1) : name; }
    private String id(Description d) { String id = ids.get(d); return id != null ? id : tell(d, ""); }
    private void over(Description d, java.util.function.BiConsumer<String, Long> say) {
        String id = id(d);
        State s = states.get(id);
        if (s.over) return;
        s.over = true;
        say.accept(id, s.from == 0 ? 0 : System.currentTimeMillis() - s.from);
    }
    @Override public void testStarted(Description d) { String id = id(d); states.get(id).from = System.currentTimeMillis(); out.start(id); }
    @Override public void testFailure(Failure f) { over(f.getDescription(), (id, ms) -> out.fail(id, ms, f.getException())); }
    @Override public void testAssumptionFailure(Failure f) { over(f.getDescription(), (id, ms) -> out.skip(id, f.getMessage())); }
    @Override public void testIgnored(Description d) { over(d, (id, ms) -> out.skip(id, d.getAnnotation(org.junit.Ignore.class) == null ? "" : d.getAnnotation(org.junit.Ignore.class).value())); }
    @Override public void testFinished(Description d) { over(d, (id, ms) -> out.pass(id, ms)); }
}
