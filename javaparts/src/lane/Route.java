package lane;

import java.nio.file.Path;
import java.util.List;

/** One web request followed through the source: address, controller, service, mapper, table and view. */
public record Route(List<Step> steps) {
	public enum Kind { URL, CONTROLLER, SERVICE, MAPPER, TABLE, VIEW }

	/** Where a step lives. {@code offset} is a character position in {@code file}. */
	public record Step(Kind kind, String label, Path file, int offset) {
	}

	/** Position of the first step in {@code file}, or -1. */
	int offsetIn(Path file) {
		return steps.stream().filter(s -> s.file().equals(file)).mapToInt(Step::offset).findFirst().orElse(-1);
	}

	public boolean contains(Path file) {
		return steps.stream().anyMatch(s -> s.file().equals(file));
	}
}
