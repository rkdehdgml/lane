package lane.junit;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import org.junit.platform.engine.DiscoverySelector;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.engine.TestSource;
import org.junit.platform.engine.discovery.DiscoverySelectors;
import org.junit.platform.engine.support.descriptor.ClassSource;
import org.junit.platform.engine.support.descriptor.MethodSource;

/** What both ways to run JUnit 5 need; nothing here may name the launcher. */
final class Common {
    private Common() { }
    static List<DiscoverySelector> selectors(List<Runner.Pick> picks) {
        List<DiscoverySelector> all = new ArrayList<>();
        for (Runner.Pick p : picks) {
            if (p.method.isEmpty()) { all.add(DiscoverySelectors.selectClass(p.type)); continue; }
            boolean found = false;
            // By reflection, because a method may take parameters; and it may come from a class above.
            for (Class<?> c = p.type; c != null && !found; c = c.getSuperclass())
                for (Method m : c.getDeclaredMethods()) if (m.getName().equals(p.method) && !m.isSynthetic()) { all.add(DiscoverySelectors.selectMethod(p.type, m)); found = true; }
            if (!found) throw new IllegalArgumentException(p.type.getName() + "." + p.method + "() 메서드를 찾지 못했습니다. 저장하고 컴파일했는지 확인하세요.");
        }
        return all;
    }
    /** Class and method behind a test, "" where there is none. */
    static String[] where(TestSource s) {
        if (s instanceof MethodSource) return new String[] {((MethodSource) s).getClassName(), ((MethodSource) s).getMethodName()};
        return new String[] {s instanceof ClassSource ? ((ClassSource) s).getClassName() : "", ""};
    }

    static void finish(Runner out, String id, long ms, TestExecutionResult r, boolean engine, String name) {
        Throwable e = r.getThrowable().orElse(null);
        if (engine) {
            if (e == null) return;
            out.add(id, "", name, true, "", "");
        }
        if (r.getStatus() == TestExecutionResult.Status.SUCCESSFUL) out.pass(id, ms);
        else if (r.getStatus() == TestExecutionResult.Status.ABORTED) out.skip(id, e == null ? "" : e.getMessage());
        else out.fail(id, ms, e == null ? new IllegalStateException("failed without a reason") : e);
    }
}
