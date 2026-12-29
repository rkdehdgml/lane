package lane.junit;

import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.ServiceLoader;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import org.junit.platform.engine.ConfigurationParameters;
import org.junit.platform.engine.DiscoverySelector;
import org.junit.platform.engine.EngineDiscoveryRequest;
import org.junit.platform.engine.EngineExecutionListener;
import org.junit.platform.engine.ExecutionRequest;
import org.junit.platform.engine.TestDescriptor;
import org.junit.platform.engine.TestEngine;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.engine.UniqueId;
import org.junit.platform.engine.reporting.ReportEntry;

/** JUnit 5 without its launcher, which a project rarely names and Maven only fetches for its own runs. What newer versions want besides is handed over by reflection, because it has other names in each. */
final class Bare implements EngineExecutionListener {
    private static final class Settings implements ConfigurationParameters {
        @Override public Optional<String> get(String key) { return Optional.ofNullable(System.getProperty(key)); }
        @Override public Optional<Boolean> getBoolean(String key) { return get(key).map(Boolean::parseBoolean); }
        @Deprecated @Override public int size() { return 0; }
        @Override public java.util.Set<String> keySet() { return Collections.emptySet(); }
    }
    private final Runner out;
    private final Map<UniqueId, Long> from = new ConcurrentHashMap<>();
    private Bare(Runner out) { this.out = out; }

    static void run(List<Runner.Pick> picks, Runner out) throws Exception {
        List<DiscoverySelector> all = Common.selectors(picks);
        ConfigurationParameters settings = new Settings();
        EngineDiscoveryRequest ask = (EngineDiscoveryRequest) Proxy.newProxyInstance(Bare.class.getClassLoader(), new Class<?>[] {EngineDiscoveryRequest.class}, (self, m, args) -> {
            switch (m.getName()) {
                case "getSelectorsByType": return all.stream().filter(((Class<?>) args[0])::isInstance).collect(Collectors.toList());
                case "getFiltersByType": return Collections.emptyList();
                case "getConfigurationParameters": return settings;
                case "getDiscoveryListener": return m.getReturnType().getField("NOOP").get(null);
                default: return m.getReturnType().isInterface() ? folders(m.getReturnType()) : null;
            }
        });
        int engines = 0;
        for (TestEngine e : ServiceLoader.load(TestEngine.class)) {
            engines++;
            TestDescriptor root = e.discover(ask, UniqueId.forEngine(e.getId()));
            root.accept(TestDescriptor::prune);
            Bare b = new Bare(out);
            for (TestDescriptor c : root.getChildren()) b.walk(c);
            List<AutoCloseable> after = new ArrayList<>();
            try { e.execute(request(root, b, settings, after)); }
            catch (ReflectiveOperationException | RuntimeException | LinkageError x) { throw new IllegalStateException("이 버전의 JUnit은 junit-platform-launcher가 있어야 합니다. mvn test를 한 번 실행하거나, org.junit.platform:junit-platform-launcher를 test 의존성에 더하세요.", x); }
            finally { for (AutoCloseable c : after) c.close(); }
        }
        if (engines == 0) throw new IllegalStateException("클래스 경로에 JUnit 5 엔진이 없습니다. org.junit.jupiter:junit-jupiter-engine을 test 의존성에 더하세요.");
    }
    private static ExecutionRequest request(TestDescriptor root, Bare b, ConfigurationParameters settings, List<AutoCloseable> after) throws ReflectiveOperationException {
        Method make = null;
        for (Method m : ExecutionRequest.class.getMethods()) if (m.getName().equals("create") && (make == null || m.getParameterCount() > make.getParameterCount())) make = m;
        if (make == null) return new ExecutionRequest(root, b, settings);
        Object[] args = new Object[make.getParameterCount()];
        Object[] known = {root, b, settings};
        for (int i = 0; i < args.length; i++) {
            Class<?> t = make.getParameterTypes()[i];
            if (i < known.length) args[i] = known[i];
            else if (t.getSimpleName().startsWith("OutputDirectory")) args[i] = folders(t);
            else if (t.getSimpleName().equals("CancellationToken")) args[i] = t.getMethod("create").invoke(null);
            else {
                // The store of a run lies in the store of a session.
                Object session = t.getConstructor(t).newInstance((Object) null);
                args[i] = t.getConstructor(t).newInstance(session);
                after.add((AutoCloseable) args[i]);
                after.add((AutoCloseable) session);
            }
        }
        return (ExecutionRequest) make.invoke(null, args);
    }
    /** Where tests may write reports: a folder for temporary files, made when somebody asks. */
    private static Object folders(Class<?> type) {
        // In some versions the one kind is a special case of the other, and both are asked for.
        Class<?> most = type;
        try { Class<?> c = Class.forName("org.junit.platform.engine.reporting.OutputDirectoryProvider"); if (type.isAssignableFrom(c)) most = c; } catch (ClassNotFoundException e) { /* the older versions have none */ }
        return Proxy.newProxyInstance(Bare.class.getClassLoader(), new Class<?>[] {most}, (self, m, args) -> m.getName().equals("toString") ? "Lane" : m.getReturnType() == Path.class ? Files.createTempDirectory("lane-junit") : null);
    }
    private void tell(TestDescriptor t) { String[] w = Common.where(t.getSource().orElse(null)); out.add(t.getUniqueId().toString(), t.getParent().map(p -> p.getUniqueId().toString()).orElse(""), t.getDisplayName(), !t.isTest(), w[0], w[1]); }
    private void walk(TestDescriptor t) { tell(t); for (TestDescriptor c : t.getChildren()) walk(c); }
    @Override public void dynamicTestRegistered(TestDescriptor t) { tell(t); }
    @Override public void executionStarted(TestDescriptor t) { from.put(t.getUniqueId(), System.currentTimeMillis()); if (!t.isRoot()) out.start(t.getUniqueId().toString()); }
    @Override public void executionSkipped(TestDescriptor t, String why) { out.skip(t.getUniqueId().toString(), why); }
    @Override public void executionFinished(TestDescriptor t, TestExecutionResult r) { Common.finish(out, t.getUniqueId().toString(), System.currentTimeMillis() - from.getOrDefault(t.getUniqueId(), System.currentTimeMillis()), r, t.isRoot(), t.getDisplayName()); }
    @Override public void reportingEntryPublished(TestDescriptor t, ReportEntry e) { }
}
