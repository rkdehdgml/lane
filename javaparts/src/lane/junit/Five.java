package lane.junit;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.launcher.TestExecutionListener;
import org.junit.platform.launcher.TestIdentifier;
import org.junit.platform.launcher.TestPlan;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;

/** JUnit 5 and later through its launcher. */
final class Five implements TestExecutionListener {
    private final Runner out;
    private final Map<String, Long> from = new ConcurrentHashMap<>();
    private Five(Runner out) { this.out = out; }

    static void run(List<Runner.Pick> picks, Runner out) {
        LauncherFactory.create().execute(LauncherDiscoveryRequestBuilder.request().selectors(Common.selectors(picks)).build(), new Five(out));
    }
    private void tell(TestIdentifier t) {
        String[] w = Common.where(t.getSource().orElse(null));
        // The engines themselves are of no interest.
        if (t.getParentId().isPresent()) out.add(t.getUniqueId(), t.getParentId().get(), t.getDisplayName(), !t.isTest(), w[0], w[1]);
    }
    private void walk(TestPlan plan, TestIdentifier t) { tell(t); for (TestIdentifier c : plan.getChildren(t)) walk(plan, c); }
    @Override public void testPlanExecutionStarted(TestPlan plan) { for (TestIdentifier t : plan.getRoots()) walk(plan, t); }
    @Override public void dynamicTestRegistered(TestIdentifier t) { tell(t); }
    @Override public void executionStarted(TestIdentifier t) { from.put(t.getUniqueId(), System.currentTimeMillis()); if (t.getParentId().isPresent()) out.start(t.getUniqueId()); }
    @Override public void executionSkipped(TestIdentifier t, String why) { out.skip(t.getUniqueId(), why); }
    @Override public void executionFinished(TestIdentifier t, TestExecutionResult r) { Common.finish(out, t.getUniqueId(), System.currentTimeMillis() - from.getOrDefault(t.getUniqueId(), System.currentTimeMillis()), r, !t.getParentId().isPresent(), t.getDisplayName()); }
}
