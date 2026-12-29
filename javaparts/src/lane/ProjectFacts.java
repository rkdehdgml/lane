package lane;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What {@link LinkCheck} needs to know about a whole project: MyBatis settings, type aliases, table definitions and computed getters. */
final class ProjectFacts {
	private static final Pattern CONFIG = Pattern.compile("<setting\\b[^>]*\\bname\\s*=\\s*\"(\\w+)\"[^>]*\\bvalue\\s*=\\s*\"(\\w+)\"");
	private static final Pattern ALIAS = Pattern.compile("<typeAlias\\b([^>]*)>");
	private static final Pattern BOOT = Pattern.compile("(?m)^\\s*(?:[\\w.]*\\.)?map-?underscore-?to-?camel-?case\\s*[:=]\\s*(true|false)", Pattern.CASE_INSENSITIVE);
	private static final Pattern CODE = Pattern.compile("setMapUnderscoreToCamelCase\\s*\\(\\s*(true|false)");
	private static final Pattern TABLE = Pattern.compile("\\bCREATE\\s+(?:\\w+\\s+)*?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?([\\w.\"`]+)\\s*\\(", Pattern.CASE_INSENSITIVE);
	private static final Pattern GETTER = Pattern.compile("\\bpublic\\s+[\\w<>\\[\\], .]+\\s(?:get|is)([A-Z]\\w*)\\s*\\(\\s*\\)");

	/** The setting mapUnderscoreToCamelCase; null when it was not found or files disagree. */
	Boolean camelCase;
	String autoMapping = "";
	/** Lower-case alias to class name. */
	final Map<String, String> aliases = new HashMap<>();
	/** Upper-case table name to its upper-case columns, joined over all SQL files. */
	final Map<String, Set<String>> tables = new HashMap<>();
	/** Properties that some class offers through a getter without a field of that name. */
	private final Set<String> computed = new HashSet<>();
	boolean settled;

	/** Reads the project. Takes time on large projects: do not call it on the UI thread. */
	ProjectFacts(Path root) throws IOException {
		Files.walkFileTree(root, new SimpleFileVisitor<>() {
			@Override
			public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes a) {
				String n = dir.getFileName() == null ? "" : dir.getFileName().toString();
				return !dir.equals(root) && (n.startsWith(".") || RouteFinder.SKIP.contains(n)) ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult visitFile(Path file, BasicFileAttributes a) throws IOException {
				String n = file.getFileName().toString();
				if (n.endsWith(".xml")) {
					xml(LinkCheck.blankXmlComments(Source.read(file)));
				} else if (n.endsWith(".sql")) {
					sql(Source.read(file));
				} else if (n.endsWith(".java")) {
					java(Source.blank(Source.read(file), true));
				} else if (n.matches("application.*\\.(ya?ml|properties)")) {
					camel(BOOT.matcher(Source.read(file).replaceAll("(?m)^\\s*#.*$", "")));
				}
				return FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult visitFileFailed(Path file, IOException e) {
				return FileVisitResult.CONTINUE;
			}
		});
	}

	boolean computed(String property) {
		return computed.contains(property);
	}

	private void camel(Matcher m) {
		while (m.find()) {
			found(Boolean.valueOf(m.group(1).toLowerCase(Locale.ROOT)));
		}
	}

	private void found(Boolean value) {
		camelCase = !settled || value.equals(camelCase) ? value : null;
		settled = true;
	}

	private void xml(String text) {
		if (text.contains("mapUnderscoreToCamelCase") || text.contains("autoMappingBehavior") || text.contains("<settings")) {
			boolean seen = false;
			Matcher m = CONFIG.matcher(text);
			while (m.find()) {
				if (m.group(1).equals("mapUnderscoreToCamelCase")) {
					found(Boolean.valueOf(m.group(2)));
					seen = true;
				} else if (m.group(1).equals("autoMappingBehavior")) {
					autoMapping = m.group(2);
				}
			}
			if (!seen && text.contains("mybatis.org//DTD Config") && !settled) {
				// A MyBatis configuration without the setting: MyBatis' own default is false.
				found(Boolean.FALSE);
			}
		}
		Matcher a = ALIAS.matcher(text);
		while (a.find()) {
			Map<String, String> x = LinkCheck.attributes(a.group(1));
			if (x.containsKey("alias") && x.containsKey("type")) {
				aliases.put(x.get("alias").toLowerCase(Locale.ROOT), x.get("type"));
			}
		}
	}

	private void java(String code) {
		camel(CODE.matcher(code));
		Matcher g = GETTER.matcher(code);
		while (g.find()) {
			String property = Character.toLowerCase(g.group(1).charAt(0)) + g.group(1).substring(1);
			if (!Pattern.compile("\\b" + property + "\\b").matcher(code).find()) {
				computed.add(property);
			}
		}
	}

	private void sql(String raw) {
		String text = raw.replaceAll("--[^\\n]*", " ").replaceAll("(?s)/\\*.*?\\*/", " ");
		Matcher m = TABLE.matcher(text);
		while (m.find()) {
			String name = m.group(1).replaceAll("[\"`]", "");
			Set<String> columns = tables.computeIfAbsent(name.substring(name.lastIndexOf('.') + 1).toUpperCase(Locale.ROOT), k -> new HashSet<>());
			int depth = 1;
			int from = m.end();
			for (int i = from; i < text.length() && depth > 0; i++) {
				char c = text.charAt(i);
				depth += c == '(' ? 1 : c == ')' ? -1 : 0;
				if (depth == 0 || depth == 1 && c == ',') {
					String word = text.substring(from, i).strip().split("\\s+")[0].replaceAll("[\"`]", "");
					columns.add(word.toUpperCase(Locale.ROOT));
					from = i + 1;
				}
			}
		}
	}
}
