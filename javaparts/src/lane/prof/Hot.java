package lane.prof;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import jdk.jfr.consumer.RecordedEvent;
import jdk.jfr.consumer.RecordedFrame;
import jdk.jfr.consumer.RecordingFile;

/** Says in short what a recording of the Flight Recorder holds: where the time and the memory went. */
public final class Hot {
    private Hot() { }
    /** The server writes its recording as the last thing it does, and its console may be gone before that. */
    private static boolean complete(Path file) throws InterruptedException {
        long before = -1;
        for (int i = 0; i < 60; i++) {
            try {
                long now = Files.size(file);
                if (now > 0 && now == before) { new RecordingFile(file).close(); return true; }
                before = now;
            } catch (IOException e) { before = -1; }
            Thread.sleep(500);
        }
        return false;
    }
    public static void main(String[] args) throws IOException, InterruptedException {
        PrintStream out = System.out;
        Path file = Path.of(args[0]);
        out.println("기록을 읽는 중: " + file);
        if (!complete(file)) { out.println("기록 파일이 없습니다. 서버가 스스로 끝나야 기록이 남습니다: " + file); System.exit(1); }
        Map<String, Integer> self = new HashMap<>(), all = new HashMap<>(), made = new HashMap<>();
        int samples = 0, collections = 0;
        double paused = 0;
        try (RecordingFile r = new RecordingFile(file)) {
            while (r.hasMoreEvents()) {
                RecordedEvent e = r.readEvent();
                String type = e.getEventType().getName();
                if (type.equals("jdk.GarbageCollection")) { collections++; paused += e.getDuration("sumOfPauses").toNanos() / 1e6; }
                boolean run = type.equals("jdk.ExecutionSample");
                if (!run && !type.startsWith("jdk.ObjectAllocation") || e.getStackTrace() == null) continue;
                List<RecordedFrame> frames = e.getStackTrace().getFrames();
                if (frames.isEmpty()) continue;
                if (!run) { made.merge(name(frames.get(0)), 1, Integer::sum); continue; }
                samples++;
                self.merge(name(frames.get(0)), 1, Integer::sum);
                Set<String> once = new HashSet<>();
                for (RecordedFrame f : frames) if (once.add(name(f))) all.merge(name(f), 1, Integer::sum);
            }
        }
        out.println("프로파일 기록: " + file);
        out.println("CPU 표본 " + samples + "개, GC " + collections + "번, GC로 멈춘 시간 " + Math.round(paused) + " ms");
        top(out, "직접 시간을 쓴 메서드", self, samples);
        top(out, "부른 것까지 합쳐 시간을 쓴 메서드", all, samples);
        top(out, "객체를 많이 만든 메서드", made, made.values().stream().mapToInt(Integer::intValue).sum());
    }
    private static String name(RecordedFrame f) { return f.getMethod().getType().getName() + "." + f.getMethod().getName() + "()"; }
    private static void top(PrintStream out, String title, Map<String, Integer> all, int sum) {
        out.println();
        out.println(title + (all.isEmpty() ? ": 없음" : ""));
        all.entrySet().stream().sorted(Map.Entry.<String, Integer>comparingByValue(Comparator.reverseOrder()).thenComparing(Map.Entry.comparingByKey())).limit(20)
            .forEach(e -> out.printf("  %5.1f%%  %s%n", 100.0 * e.getValue() / Math.max(1, sum), e.getKey()));
    }
}
