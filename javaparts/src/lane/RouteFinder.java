package lane;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import lane.Route.Kind;
import lane.Route.Step;

/**
 * Follows a Spring request handler to its service, MyBatis mapper, table and JSP by reading the source text. It is a reading aid: a step that cannot be found is
 * left out, never guessed.
 */
public final class RouteFinder {
	static final Set<String> SKIP = Set.of("target", "build", "bin", "out", "node_modules", "classes");
	private static final Pattern MAPPING = Pattern.compile("@(?:Request|Get|Post|Put|Delete|Patch)Mapping\\b");
	private static final Pattern CONTROLLER = Pattern.compile("@(?:Rest)?Controller\\b");
	private static final Pattern DATABASE = Pattern.compile("(?im)^[ \\t]*[\\w.-]*db[._-]?type[ \\t]*[=:][ \\t]*([\\w-]+)");
	static final Pattern NAMESPACE = Pattern.compile("<mapper\\s[^>]*?namespace\\s*=\\s*\"([^\"]+)\"");
	private static final Pattern STRING = Pattern.compile("\"([^\"\\n]*)\"");
	private static final Pattern CALL = Pattern.compile("\\b(\\w+)\\s*\\.\\s*(\\w+)\\s*\\(");
	private static final Pattern VIEW = Pattern.compile("(?:\\breturn\\s+|new\\s+ModelAndView\\s*\\(\\s*|setViewName\\s*\\(\\s*)\"([^\"\\n]+)\"");
	private static final Pattern TABLE = Pattern.compile("\\b(?:FROM|INTO|UPDATE)\\s+([\\p{L}_][\\p{L}\\p{N}_.$]*)", Pattern.CASE_INSENSITIVE);

	private final Path root;
	private final Map<String, Path> java = new HashMap<>();
	private final Map<String, List<Path>> mappers = new HashMap<>();
	private final List<Path> views = new ArrayList<>();
	private final Set<String> databases = new HashSet<>();
	/** Every route of the project; made on first use because it reads all controllers and what they call. */
	private List<Route> all;

	private record Handler(String name, int start, int bodyStart, int bodyEnd) {
	}

	private record Target(Path file, String text, int offset, int end) {
	}

	/** Reads the names of all sources below {@code root}. Takes time on large projects: do not call it on the UI thread. */
	public RouteFinder(Path root) throws IOException {
		this.root = root;
		Files.walkFileTree(root, new SimpleFileVisitor<>() {
			@Override
			public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes a) {
				String n = dir.getFileName() == null ? "" : dir.getFileName().toString();
				return !dir.equals(root) && (n.startsWith(".") || SKIP.contains(n)) ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult visitFile(Path file, BasicFileAttributes a) throws IOException {
				String n = file.getFileName().toString();
				if (n.endsWith(".java")) {
					java.putIfAbsent(n.substring(0, n.length() - 5), file);
				} else if (n.endsWith(".jsp") || n.endsWith(".html")) {
					views.add(file);
				} else if (n.endsWith(".properties")) {
					Matcher m = DATABASE.matcher(Source.read(file));
					while (m.find()) {
						databases.add(m.group(1).toLowerCase(Locale.ROOT));
					}
				} else if (n.endsWith(".xml")) {
					Matcher m = NAMESPACE.matcher(Source.read(file));
					if (m.find()) {
						mappers.computeIfAbsent(m.group(1), k -> new ArrayList<>()).add(file);
					}
				}
				return FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult visitFileFailed(Path file, IOException e) {
				return FileVisitResult.CONTINUE;
			}
		});
		// Projects that keep one mapper file per database name the one in use in a setting such as Globals.DbType.
		mappers.values().forEach(l -> l.sort(Comparator.<Path, Boolean>comparing(p -> !forUsedDatabase(p)).thenComparing(Comparator.naturalOrder())));
	}

	private boolean forUsedDatabase(Path mapper) {
		String n = mapper.getFileName().toString().toLowerCase(Locale.ROOT);
		return databases.stream().anyMatch(d -> n.endsWith("_" + d + ".xml") || n.endsWith("-" + d + ".xml"));
	}

	/**
	 * A route that passes through {@code file}, for files that are not controllers. Of several, the one whose step starts closest before {@code caret} wins.
	 */
	public synchronized Optional<Route> through(Path file, int caret) throws IOException {
		if (all == null) {
			List<Route> found = new ArrayList<>();
			for (Path p : java.values().stream().sorted().toList()) {
				String text = Source.read(p);
				if (text.contains("Controller")) {
					for (Request r : requests(text)) {
						find(p, text, r.offset).ifPresent(found::add);
					}
				}
			}
			all = List.copyOf(found);
		}
		Route best = null;
		int bestAt = -1;
		for (Route r : all) {
			for (Step s : r.steps()) {
				if (s.file().equals(file) && s.offset() <= caret && s.offset() > bestAt) {
					best = r;
					bestAt = s.offset();
				}
			}
		}
		return Optional.ofNullable(best);
	}

	public Path root() {
		return root;
	}

	/** The route of the handler method around {@code caret}; empty when the text is not a controller or the caret is outside every handler. */
	public Optional<Route> find(Path file, String text, int caret) throws IOException {
		String noComments = Source.blank(text, false);
		String code = Source.blank(text, true);
		Matcher c = CONTROLLER.matcher(code);
		if (!c.find()) {
			return Optional.empty();
		}
		int classAt = code.indexOf("class", c.end());
		int classBody = classAt < 0 ? -1 : code.indexOf('{', classAt);
		if (classBody < 0) {
			return Optional.empty();
		}
		Handler h = handlers(code, classBody).stream().filter(x -> caret >= x.start && caret <= x.bodyEnd).findFirst().orElse(null);
		if (h == null) {
			return Optional.empty();
		}
		List<Step> steps = new ArrayList<>();
		String url = address(noComments, code, 0, classBody) + address(noComments, code, h.start, h.bodyStart);
		steps.add(new Step(Kind.URL, url.isEmpty() ? h.name + "()" : url.replaceAll("/{2,}", "/"), file, h.start));
		steps.add(new Step(Kind.CONTROLLER, simpleName(file), file, h.start));
		follow(code, h).forEach(steps::add);
		view(noComments.substring(h.bodyStart, h.bodyEnd)).ifPresent(steps::add);
		return Optional.of(new Route(List.copyOf(steps)));
	}

	/** One address a controller answers. {@code verb} is empty when the mapping accepts every HTTP method. */
	record Request(String verb, String url, String method, int offset) {
	}

	/** Every address in a controller source; empty for other classes. */
	static List<Request> requests(String text) {
		String code = Source.blank(text, true);
		Matcher c = CONTROLLER.matcher(code);
		int classAt = c.find() ? code.indexOf("class", c.end()) : -1;
		int classBody = classAt < 0 ? -1 : code.indexOf('{', classAt);
		if (classBody < 0) {
			return List.of();
		}
		String noComments = Source.blank(text, false);
		String base = address(noComments, code, 0, classBody);
		List<Request> found = new ArrayList<>();
		for (Handler h : handlers(code, classBody)) {
			String url = (base + address(noComments, code, h.start, h.bodyStart)).replaceAll("/{2,}", "/");
			if (!url.isEmpty()) {
				Matcher verb = Pattern.compile("@(Get|Post|Put|Delete|Patch)Mapping").matcher(code).region(h.start, h.bodyStart);
				found.add(new Request(verb.find() ? verb.group(1).toUpperCase(Locale.ROOT) : "", url, h.name, h.start));
			}
		}
		return found;
	}

	private static List<Handler> handlers(String code, int from) {
		List<Handler> found = new ArrayList<>();
		Matcher m = MAPPING.matcher(code);
		int at = from;
		while (m.find(at)) {
			int p = m.end();
			// Skip the arguments of this and any following annotation, up to the method's own parameter list.
			Matcher sig = Pattern.compile("(@[\\w.]+\\s*(\\()?)|(\\w+)\\s*\\(").matcher(code);
			int params = -1;
			String name = "";
			if (p < code.length() && code.substring(p).stripLeading().startsWith("(")) {
				p = Source.close(code, code.indexOf('(', p));
			}
			while (sig.find(p)) {
				if (sig.group(1) == null) {
					name = sig.group(3);
					params = sig.end() - 1;
					break;
				}
				p = sig.group(2) == null ? sig.end() : Source.close(code, sig.end() - 1);
			}
			if (params < 0) {
				break;
			}
			int body = code.indexOf('{', Source.close(code, params));
			if (body < 0) {
				break;
			}
			int end = Source.close(code, body);
			found.add(new Handler(name, m.start(), body, end));
			at = end;
		}
		return found;
	}

	/** First path string inside the mapping annotation between two positions. */
	private static String address(String text, String code, int from, int to) {
		Matcher m = MAPPING.matcher(code).region(from, to);
		if (!m.find()) {
			return "";
		}
		int open = m.end();
		while (open < to && Character.isWhitespace(code.charAt(open))) {
			open++;
		}
		if (open >= to || code.charAt(open) != '(') {
			return "";
		}
		String args = text.substring(open, Source.close(code, open));
		Matcher named = Pattern.compile("\\b(?:value|path)\\s*=\\s*\\{?\\s*\"([^\"]*)\"").matcher(args);
		Matcher plain = Pattern.compile("^\\(\\s*\\{?\\s*\"([^\"]*)\"").matcher(args);
		String found = named.find() ? named.group(1) : plain.find() ? plain.group(1) : "";
		return found.isEmpty() || found.startsWith("/") ? found : "/" + found;
	}

	/** Service, mapper and table of the call in the handler that fits its name best. */
	private List<Step> follow(String code, Handler h) throws IOException {
		List<Step> best = List.of();
		int bestScore = -1;
		for (String[] call : calls(code, h.bodyStart, h.bodyEnd)) {
			Target service = method(call[0], call[1]);
			if (service == null) {
				continue;
			}
			List<Step> steps = new ArrayList<>();
			Kind first = isMapper(service.file) ? Kind.MAPPER : Kind.SERVICE;
			steps.add(new Step(first, simpleName(service.file), service.file, service.offset));
			steps.addAll(first == Kind.MAPPER ? sql(service, call[1]) : throughMapper(service, call[1]));
			int score = commonPrefix(call[1], h.name) + (steps.size() > 1 ? 100 : 0) + (steps.size() > 2 ? 100 : 0);
			if (score > bestScore) {
				bestScore = score;
				best = steps;
			}
		}
		return best;
	}

	private List<Step> throughMapper(Target service, String wanted) throws IOException {
		List<Step> best = List.of();
		int bestScore = -1;
		for (String[] call : calls(Source.blank(service.text, true), service.offset, service.end)) {
			Target mapper = method(call[0], call[1]);
			if (mapper == null || !isMapper(mapper.file)) {
				continue;
			}
			int score = commonPrefix(call[1], wanted);
			if (score > bestScore) {
				bestScore = score;
				best = new ArrayList<>(List.of(new Step(Kind.MAPPER, simpleName(mapper.file), mapper.file, mapper.offset)));
				best.addAll(sql(mapper, call[1]));
			}
		}
		return best;
	}

	/** {type, method} of every call on a field declared in the same class, in source order and without repeats. */
	private static List<String[]> calls(String code, int from, int to) {
		List<String[]> found = new ArrayList<>();
		Set<String> seen = new HashSet<>();
		Matcher m = CALL.matcher(code).region(from, to);
		while (m.find()) {
			Matcher field = Pattern.compile("\\b([A-Z]\\w*)(?:<[^;{}()]*>)?\\s+" + m.group(1) + "\\s*[;=,)]").matcher(code);
			if (field.find() && seen.add(field.group(1) + "." + m.group(2))) {
				found.add(new String[] { field.group(1), m.group(2) });
			}
		}
		return found;
	}

	/** Finds a method by type name, preferring the class that implements an interface over the interface itself. */
	private Target method(String type, String name) throws IOException {
		Path declared = java.get(type);
		if (declared == null) {
			return null;
		}
		Path impl = java.get(type + "Impl");
		for (Path file : impl == null ? List.of(declared) : List.of(impl, declared)) {
			String text = Source.read(file);
			String code = Source.blank(text, true);
			Matcher m = Pattern.compile("[\\w>\\]]\\s+" + name + "\\s*\\(").matcher(code);
			while (m.find()) {
				int after = Source.close(code, m.end() - 1);
				Matcher rest = Pattern.compile("\\G\\s*(?:throws\\s+[\\w.,\\s]+)?([;{])").matcher(code);
				if (code.substring(m.start(), m.end()).matches("(?s)n\\s.*") && code.startsWith("return", Math.max(0, m.start() - 5))) {
					continue;
				}
				if (rest.find(after)) {
					int end = rest.group(1).equals("{") ? Source.close(code, rest.start(1)) : rest.end();
					return new Target(file, text, m.start() + 1, end);
				}
			}
		}
		return null;
	}

	private static boolean isMapper(Path file) {
		return simpleName(file).matches(".*(Mapper|DAO|Dao|Repository)(Impl)?");
	}

	/** The table of the SQL behind a mapper method: MyBatis XML by statement id, in the interface style or the "Namespace.id" string style. */
	private List<Step> sql(Target mapper, String name) throws IOException {
		String text = Source.blank(mapper.text, false);
		Matcher pkg = Pattern.compile("\\bpackage\\s+([\\w.]+)").matcher(text);
		String full = (pkg.find() ? pkg.group(1) + "." : "") + simpleName(mapper.file);
		List<String[]> ids = new ArrayList<>(List.of(new String[] { full, name }, new String[] { simpleName(mapper.file), name }));
		Matcher s = STRING.matcher(text).region(mapper.offset, mapper.end);
		while (s.find()) {
			int dot = s.group(1).lastIndexOf('.');
			if (dot > 0) {
				ids.add(0, new String[] { s.group(1).substring(0, dot), s.group(1).substring(dot + 1) });
			}
		}
		for (String[] id : ids) {
			for (Path xml : mappers.getOrDefault(id[0], List.of())) {
				String all = Source.read(xml);
				Matcher tag = Pattern.compile("<(select|insert|update|delete)\\b[^>]*?\\bid\\s*=\\s*\"" + Pattern.quote(id[1]) + "\"").matcher(all);
				if (tag.find()) {
					int end = all.indexOf("</" + tag.group(1), tag.end());
					Matcher t = TABLE.matcher(all).region(tag.end(), end < 0 ? all.length() : end);
					return List.of(new Step(Kind.TABLE, t.find() ? t.group(1) : id[1], xml, tag.start()));
				}
			}
		}
		return List.of();
	}

	/** The last view name in the handler. Earlier ones are usually guards such as a login page. */
	private Optional<Step> view(String body) {
		String name = null;
		Matcher m = VIEW.matcher(body);
		while (m.find()) {
			if (!m.group(1).startsWith("redirect:") && !m.group(1).startsWith("forward:")) {
				name = m.group(1);
			}
		}
		if (name == null) {
			return Optional.empty();
		}
		String tail = (name.startsWith("/") ? name : "/" + name).replaceAll("\\.(jsp|html)$", "");
		return views.stream().filter(p -> p.toString().replace('\\', '/').replaceAll("\\.(jsp|html)$", "").endsWith(tail)).sorted().findFirst()
				.map(p -> new Step(Kind.VIEW, p.getFileName().toString(), p, 0));
	}

	private static String simpleName(Path file) {
		return file.getFileName().toString().replaceAll("\\.java$", "");
	}

	private static int commonPrefix(String a, String b) {
		int n = 0;
		while (n < a.length() && n < b.length() && a.charAt(n) == b.charAt(n)) {
			n++;
		}
		return n;
	}
}
