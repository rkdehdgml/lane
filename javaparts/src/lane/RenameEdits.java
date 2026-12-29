package lane;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import lane.JavaIndex.Param;
import lane.JavaIndex.Type;
import lane.JavaIndex.Unit;
import lane.Markup.Attr;
import lane.Markup.Tag;
import lane.Route.Kind;
import lane.Route.Step;

/**
 * Works out which places in mapper XML, JSP pages and mapper names in Java strings have to follow a rename in Java. A place is an edit only when the source shows
 * that it means the renamed thing. A place that may mean it is a doubt, for the user to look at. Nothing is written.
 */
final class RenameEdits {
	/** Replaces {@code length} characters at {@code offset}. {@code what} describes the place. */
	record Edit(Path file, int offset, int length, String text, String what) {
	}

	record Doubt(Path file, int offset, String why) {
	}

	record Plan(List<Edit> edits, List<Doubt> doubts) {
	}

	private static final Set<String> STATEMENTS = Set.of("select", "insert", "update", "delete");
	private static final Set<String> TYPE_ATTRIBUTES = Set.of("type", "parameterType", "resultType", "javaType", "ofType");
	private static final Set<String> REFERENCES = Set.of("extends", "refid", "resultMap", "select", "parameterMap", "resultSets");
	private static final Set<String> FIELDS = Set.of("input", "select", "textarea");
	private static final Pattern VIEW = Pattern.compile("(?:\\breturn\\s+|new\\s+ModelAndView\\s*\\(\\s*|setViewName\\s*\\(\\s*|[?:]\\s*)\"([^\"\\n:]+)\"");
	private static final Pattern EL = Pattern.compile("[$#]\\{([^}]*)\\}");
	private static final String UNKNOWN = "?";

	private static final class Mapper {
		final Path file;
		final String text;
		final String namespace;
		final List<Tag> tags;

		Mapper(Path file, String text, String namespace, List<Tag> tags) {
			this.file = file;
			this.text = text;
			this.namespace = namespace;
			this.tags = tags;
		}
	}

	/** One request method: its parameters, its body and the pages it can show. */
	private static final class Handler {
		Unit unit;
		String url;
		List<Param> params;
		String body;
		/** Just inside the body. */
		int start;
		final Set<Path> views = new LinkedHashSet<>();
		/** Type of the rows of its main SQL statement, by the model attribute that holds them. */
		final Map<String, String> fromSql = new HashMap<>();
		Route route;
		RouteFinder finder;
	}

	/** A name read in an expression of a page. {@code source} is the model attribute; {@code loop} says that it is a list the base runs through. */
	private record Use(String base, String source, boolean loop, int offset) {
	}

	private final List<Path> roots;
	private final Map<Path, String> open;
	private final BooleanSupplier cancelled;
	private final JavaIndex java = new JavaIndex();
	private final List<Mapper> mappers = new ArrayList<>();
	private final Map<Path, List<Tag>> validators = new LinkedHashMap<>();
	private final Map<Path, String> configs = new LinkedHashMap<>();
	private final Map<Path, String> pages = new LinkedHashMap<>();
	private final Map<String, String> aliases = new HashMap<>();
	private boolean aliasesByName;
	private final Map<Path, Map<Integer, Edit>> edits = new TreeMap<>();
	private final Map<Path, Map<Integer, Doubt>> doubts = new TreeMap<>();

	/**
	 * Reads the projects. Takes time: not for the UI thread.
	 *
	 * @param open text of files with unsaved changes, used instead of the text on disk
	 * @throws CancellationException when {@code cancelled} becomes true, here and in the methods below
	 */
	RenameEdits(Collection<Path> roots, Map<Path, String> open, BooleanSupplier cancelled) throws IOException {
		this.roots = List.copyOf(roots);
		this.open = open;
		this.cancelled = cancelled;
		Set<Path> seen = new HashSet<>();
		for (Path root : roots) {
			Files.walkFileTree(root, new SimpleFileVisitor<>() {
				@Override
				public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes a) {
					stopIfCancelled();
					String n = dir.getFileName() == null ? "" : dir.getFileName().toString();
					// Web projects of the old kind keep copies of the resources in WEB-INF/classes, which RouteFinder.SKIP leaves out too.
					return !dir.equals(root) && (n.startsWith(".") || RouteFinder.SKIP.contains(n)) ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
				}

				@Override
				public FileVisitResult visitFile(Path file, BasicFileAttributes a) throws IOException {
					if (seen.add(file)) {
						read(file, file.getFileName().toString());
					}
					return FileVisitResult.CONTINUE;
				}

				@Override
				public FileVisitResult visitFileFailed(Path file, IOException e) {
					return FileVisitResult.CONTINUE;
				}
			});
		}
	}

	/** The text as an editor holds it: without a byte order mark. */
	String text(Path file) throws IOException {
		String t = open.containsKey(file) ? open.get(file) : Source.read(file);
		return t.startsWith("\uFEFF") ? t.substring(1) : t;
	}

	private void stopIfCancelled() {
		if (cancelled.getAsBoolean()) {
			throw new CancellationException();
		}
	}

	private void read(Path file, String name) throws IOException {
		if (name.endsWith(".java")) {
			Unit u = new Unit(file, text(file));
			java.add(u);
			aliasesByName |= u.code.contains("setTypeAliasesPackage");
		} else if (name.endsWith(".xml")) {
			String raw = text(file);
			String t = LinkCheck.blankXmlComments(raw);
			if (t.contains("<form-validation")) {
				validators.put(file, Markup.xml(t));
				return;
			}
			aliasesByName |= t.contains("typeAliasesPackage");
			if (!t.contains("<mapper") && !t.contains("<typeAlias")) {
				return;
			}
			List<Tag> tags = Markup.xml(t);
			for (Tag g : tags) {
				if (g.name().equals("mapper") && !g.get("namespace").isEmpty()) {
					mappers.add(new Mapper(file, t, g.get("namespace"), tags));
					return;
				}
				if (g.name().equals("typeAlias") && !g.get("alias").isEmpty()) {
					aliases.put(g.get("alias").toLowerCase(Locale.ROOT), g.get("type"));
				}
				aliasesByName |= g.name().equals("package") && t.contains("<typeAliases");
			}
			configs.put(file, t);
		} else if (name.matches("application.*\\.(ya?ml|properties)")) {
			aliasesByName |= text(file).matches("(?is).*type-?aliases-?package.*");
		} else if (name.matches(".*\\.(jspf?|tag|jspx)")) {
			pages.put(file, Markup.blank(text(file), "<%--.*?--%>"));
		}
	}

	/** Several elements can be renamed in one go, each with its own plan over the same files. */
	private void reset() {
		edits.clear();
		doubts.clear();
	}

	private Plan plan() {
		List<Edit> e = edits.values().stream().flatMap(m -> m.values().stream()).toList();
		List<Doubt> d = new ArrayList<>();
		doubts.forEach((f, m) -> m.forEach((at, x) -> {
			if (!edits.getOrDefault(f, Map.of()).containsKey(at)) {
				d.add(x);
			}
		}));
		return new Plan(e, List.copyOf(d));
	}

	private void edit(Path file, int offset, int length, String text, String what) {
		edits.computeIfAbsent(file, k -> new TreeMap<>()).putIfAbsent(offset, new Edit(file, offset, length, text, what));
	}

	private void doubt(Path file, int offset, String why) {
		doubts.computeIfAbsent(file, k -> new TreeMap<>()).putIfAbsent(offset, new Doubt(file, offset, why));
	}

	// ---- A property of a class

	/** A bean property gets a new name: {@code owner} is the full name of the class that declares it. */
	Plan property(String owner, String field, String old, String now) throws IOException {
		reset();
		Set<String> family = java.family(owner, field);
		for (Mapper m : mappers) {
			stopIfCancelled();
			if (m.text.contains(old) || m.text.replace("_", "").toLowerCase(Locale.ROOT).contains(old.toLowerCase(Locale.ROOT))) {
				resultMaps(m, family, old, now);
				statements(m, family, old, now);
			}
		}
		validators.forEach((file, tags) -> validator(file, tags, family, old));
		Pattern word = word(old);
		if (pages.values().stream().anyMatch(t -> word.matcher(t).find())) {
			List<Handler> handlers = handlers();
			Map<Path, Set<Handler>> shown = shownBy(handlers);
			for (var p : pages.entrySet()) {
				stopIfCancelled();
				if (word.matcher(p.getValue()).find() && shown.containsKey(p.getKey())) {
					page(p.getKey(), p.getValue(), shown.get(p.getKey()), handlers, family, old, now);
				}
			}
		}
		return plan();
	}

	/** Commons Validator names a form after the class, but any code may pass another name: only tell. */
	private void validator(Path file, List<Tag> tags, Set<String> family, String old) {
		String form = "";
		for (Tag t : tags) {
			if (t.name().equals("form") && !t.closing()) {
				form = t.get("name");
			}
			Attr p = t.attributes().get("property");
			String now = form;
			if (t.name().equals("field") && p != null && first(p.value()).equals(old) && family.stream().anyMatch(f -> decapitalize(f.substring(f.lastIndexOf('.') + 1)).equals(now))) {
				doubt(file, p.offset(), "입력값 검사 규칙이 이 이름을 씁니다. 같은 클래스의 규칙이면 함께 고쳐야 합니다");
			}
		}
	}

	private static Pattern word(String name) {
		return Pattern.compile("(?<![\\w$])" + Pattern.quote(name) + "(?![\\w$])");
	}

	/** The class a type attribute of MyBatis means; {@link #UNKNOWN} when several could be meant, the attribute itself for other types. */
	private String mybatisType(String attribute) {
		String known = aliases.get(attribute.toLowerCase(Locale.ROOT));
		if (known != null) {
			return known;
		}
		if (attribute.indexOf('.') >= 0) {
			return attribute;
		}
		List<Unit> same = java.named(attribute);
		return same.size() == 1 ? same.get(0).full() : same.isEmpty() ? attribute : UNKNOWN;
	}

	private void resultMaps(Mapper m, Set<String> family, String old, String now) {
		Deque<String> types = new ArrayDeque<>();
		for (Tag t : m.tags) {
			boolean scope = Set.of("resultMap", "association", "collection", "case").contains(t.name());
			if (t.closing()) {
				if (scope && !types.isEmpty()) {
					types.pop();
				}
				continue;
			}
			if (!types.isEmpty() && Set.of("id", "result", "association", "collection").contains(t.name())) {
				Attr p = t.attributes().get("property");
				if (p != null && first(p.value()).equals(old)) {
					if (family.contains(types.peek())) {
						edit(m.file, p.offset(), old.length(), now, "resultMap property");
					} else if (types.peek().equals(UNKNOWN) && mentions(m, family)) {
						doubt(m.file, p.offset(), "resultMap의 클래스를 알 수 없습니다");
					}
				}
			}
			if (scope && !t.empty()) {
				String given = switch (t.name()) {
				case "resultMap" -> t.get("type");
				case "association" -> t.get("javaType");
				case "collection" -> t.get("ofType");
				default -> t.get("resultType");
				};
				// A case without its own type fills the same object as the map around it.
				types.push(!given.isEmpty() ? mybatisType(given) : t.name().equals("case") && !types.isEmpty() ? types.peek() : UNKNOWN);
			}
		}
	}

	private boolean mentions(Mapper m, Set<String> family) {
		return m.tags.stream().flatMap(t -> t.attributes().entrySet().stream()).anyMatch(a -> TYPE_ATTRIBUTES.contains(a.getKey()) && family.contains(mybatisType(a.getValue().value())));
	}

	private static String first(String path) {
		return path.strip().replaceAll("[.\\[].*", "");
	}

	private record Block(Mapper mapper, Tag tag, int end) {
	}

	private static int end(Mapper m, int index) {
		Tag t = m.tags.get(index);
		if (t.empty()) {
			return t.end();
		}
		return m.tags.stream().skip(index).filter(x -> x.closing() && x.name().equals(t.name())).mapToInt(Tag::start).findFirst().orElse(m.text.length());
	}

	/** Names by which a statement reaches its parameter: "" for the parameter itself, else the name given by @Param. */
	private Map<String, String> parameter(Block b) {
		String given = b.tag.get("parameterType");
		if (!given.isEmpty()) {
			return Map.of("", mybatisType(given));
		}
		Unit u = java.get(b.mapper.namespace);
		List<Param> params = u == null ? null : java.params(u, b.tag.get("id"), 0);
		if (params == null) {
			return Map.of("", UNKNOWN);
		}
		List<Param> real = params.stream().filter(p -> !p.type().name().matches("(?:.*\\.)?(RowBounds|ResultHandler)")).toList();
		if (real.size() == 1 && real.get(0).mapper() == null) {
			return real.get(0).type().element() == null ? Map.of("", real.get(0).type().name()) : Map.of();
		}
		Map<String, String> all = new HashMap<>();
		for (int i = 0; i < real.size(); i++) {
			Param p = real.get(i);
			String type = p.type().element() == null ? p.type().name() : UNKNOWN;
			all.put(p.mapper() == null || p.mapper().isEmpty() ? p.name() : p.mapper(), type);
			all.put("param" + (i + 1), type);
		}
		return all;
	}

	private void statements(Mapper m, Set<String> family, String old, String now) {
		boolean near = mentions(m, family);
		for (int i = 0; i < m.tags.size(); i++) {
			Tag t = m.tags.get(i);
			if (t.closing() || !STATEMENTS.contains(t.name()) && !t.name().equals("sql") || t.get("id").isEmpty()) {
				continue;
			}
			var b = new Block(m, t, end(m, i));
			if (t.name().equals("sql")) {
				fragment(b, family, old, now, near);
				continue;
			}
			Map<String, String> types = parameter(b);
			names(b, base -> state(types.get(base), family, near), types.keySet(), old, now);
			if (t.name().equals("select")) {
				autoMapped(b, family, old);
			}
		}
	}

	private enum State {
		YES, MAYBE, NO
	}

	private static State state(String type, Set<String> family, boolean near) {
		return type == null ? State.NO : family.contains(type) ? State.YES : type.equals(UNKNOWN) && near ? State.MAYBE : State.NO;
	}

	/** An {@code <sql>} fragment belongs to every statement that includes it: all of them must work with the class. */
	private void fragment(Block b, Set<String> family, String old, String now, boolean near) {
		List<Map<String, String>> users = new ArrayList<>();
		boolean typed = users(b.mapper.namespace, b.tag.get("id"), users, new HashSet<>());
		Set<String> bases = new HashSet<>();
		users.forEach(u -> bases.addAll(u.keySet()));
		names(b, base -> {
			Set<State> all = new HashSet<>();
			users.forEach(u -> all.add(state(u.get(base), family, near)));
			return all.equals(Set.of(State.YES)) && typed ? State.YES : all.contains(State.YES) || all.contains(State.MAYBE) ? State.MAYBE : State.NO;
		}, bases, old, now);
	}

	/** False when an include could not be followed. */
	private boolean users(String namespace, String id, List<Map<String, String>> found, Set<String> seen) {
		if (!seen.add(namespace + "." + id)) {
			return true;
		}
		boolean all = true;
		for (Mapper m : mappers) {
			Block around = null;
			for (int i = 0; i < m.tags.size(); i++) {
				Tag t = m.tags.get(i);
				if (!t.closing() && (STATEMENTS.contains(t.name()) || t.name().equals("sql")) && !t.get("id").isEmpty()) {
					around = new Block(m, t, end(m, i));
				}
				String ref = t.name().equals("include") ? t.get("refid") : "";
				if (around == null || !(ref.equals(namespace + "." + id) || ref.equals(id) && m.namespace.equals(namespace))) {
					continue;
				}
				if (around.tag.name().equals("sql")) {
					all &= users(m.namespace, around.tag.get("id"), found, seen);
				} else {
					found.add(parameter(around));
				}
			}
		}
		return all;
	}

	/** Every use of the name in #{}, ${}, and the conditions of dynamic tags. */
	private void names(Block b, java.util.function.Function<String, State> state, Set<String> bases, String old, String now) {
		Mapper m = b.mapper;
		List<int[]> hidden = new ArrayList<>();
		List<Integer> bound = new ArrayList<>();
		List<int[]> code = new ArrayList<>();
		for (int i = 0; i < m.tags.size(); i++) {
			Tag t = m.tags.get(i);
			if (t.closing() || t.start() < b.tag.start() || t.start() >= b.end) {
				continue;
			}
			if (t.name().equals("foreach") && (t.get("item").equals(old) || t.get("index").equals(old))) {
				hidden.add(new int[] { t.end(), end(m, i) });
			} else if (t.name().equals("bind") && t.get("name").equals(old)) {
				bound.add(t.end());
			}
			String expression = switch (t.name()) {
			case "if", "when" -> "test";
			case "foreach" -> "collection";
			case "bind" -> "value";
			default -> "";
			};
			Attr a = t.attributes().get(expression);
			if (a != null) {
				code.add(new int[] { a.offset(), a.offset() + a.value().length() });
			}
			Attr keys = t.attributes().get("keyProperty");
			if (keys != null) {
				code.add(new int[] { keys.offset(), keys.offset() + keys.value().length() });
			}
		}
		int from = b.tag.end();
		Matcher p = Pattern.compile("[#$]\\{\\s*([^},:]+)").matcher(m.text).region(from, Math.max(from, b.end));
		while (p.find()) {
			code.add(new int[] { p.start(1), p.end(1) });
		}
		Pattern name = Pattern.compile("(?<![\\w$.@#])((?:\\w+\\s*\\.\\s*)?)" + Pattern.quote(old) + "(?![\\w$]|\\s*\\()");
		for (int[] c : code) {
			Matcher n = name.matcher(quoted(m.text.substring(c[0], c[1])));
			while (n.find()) {
				int at = c[0] + n.end() - old.length();
				String base = n.group(1).replaceAll("[\\s.]", "");
				if (base.equals("_parameter")) {
					base = "";
				}
				if (base.isEmpty() && hidden.stream().anyMatch(h -> at >= h[0] && at < h[1])) {
					continue;
				}
				boolean shadowed = base.isEmpty() && bound.stream().anyMatch(x -> at >= x);
				State s = bases.contains(base) ? state.apply(base) : State.NO;
				if (s == State.YES && !shadowed) {
					edit(m.file, at, old.length(), now, "매퍼 SQL의 이름");
				} else if (s != State.NO) {
					doubt(m.file, at, shadowed ? "<bind>로 만든 값과 이름이 같습니다" : "이 SQL이 받는 값의 클래스를 확인하지 못했습니다");
				}
			}
		}
	}

	private static String quoted(String expression) {
		return Pattern.compile("'[^']*'|\"[^\"]*\"|&quot;.*?&quot;").matcher(expression).replaceAll(x -> " ".repeat(x.group().length()));
	}

	/** A property filled by a column of the same name stays empty after the rename, although no line of the mapper names it. */
	private void autoMapped(Block b, Set<String> family, String old) {
		String map = b.tag.get("resultMap");
		String type = b.tag.get("resultType");
		if (!map.isEmpty()) {
			for (int i = 0; i < b.mapper.tags.size(); i++) {
				Tag t = b.mapper.tags.get(i);
				if (!t.closing() && t.name().equals("resultMap") && (t.get("id").equals(map) || map.equals(b.mapper.namespace + "." + t.get("id")))) {
					type = t.get("type");
					int end = end(b.mapper, i);
					if (!t.get("extends").isEmpty() || b.mapper.tags.stream().anyMatch(x -> x.start() > t.start() && x.start() < end && first(x.get("property")).equals(old))) {
						return;
					}
				}
			}
		}
		if (type.isEmpty() || !family.contains(mybatisType(type))) {
			return;
		}
		String sql = b.mapper.text.substring(b.tag.end(), Math.max(b.tag.end(), b.end)).replaceAll("<!\\[CDATA\\[|\\]\\]>", " ").replaceAll("</?[a-z]\\w*[^>]*>", " ");
		LinkCheck.Columns c = LinkCheck.Sql.columns(sql);
		if (c.find(old) != null || c.camel(old) != null) {
			doubt(b.mapper.file, b.tag.start(), "이 SELECT의 컬럼 이름이 바꾸기 전 이름에 자동으로 연결됩니다. 별칭이나 resultMap을 맞춰야 합니다");
		}
	}

	// ---- Controllers

	private List<Handler> handlers() throws IOException {
		List<Handler> found = new ArrayList<>();
		for (Path root : roots) {
			RouteFinder finder = null;
			for (Unit u : java.all()) {
				if (!u.code.contains("Controller") || !u.file.startsWith(root) || roots.stream().anyMatch(r -> r.startsWith(root) && !r.equals(root) && u.file.startsWith(r))) {
					continue;
				}
				stopIfCancelled();
				for (var r : RouteFinder.requests(u.text)) {
					if (finder == null) {
						finder = new RouteFinder(root);
					}
					Handler h = handler(u, r);
					if (h != null) {
						h.finder = finder;
						found.add(h);
					}
				}
			}
		}
		return found;
	}

	private Handler handler(Unit u, RouteFinder.Request r) {
		Matcher m = Pattern.compile("[\\w>\\]]\\s+" + Pattern.quote(r.method()) + "\\s*\\(").matcher(u.code);
		if (!m.find(r.offset())) {
			return null;
		}
		int open = u.code.indexOf('{', Source.close(u.code, m.end() - 1));
		if (open < 0) {
			return null;
		}
		var h = new Handler();
		h.unit = u;
		h.url = r.url();
		h.params = java.params(u, r.method(), r.offset());
		h.body = u.plain.substring(open, Source.close(u.code, open));
		h.start = open + 1;
		Matcher v = VIEW.matcher(h.body);
		while (v.find()) {
			String tail = "/" + v.group(1).replaceAll("^/+|\\.jsp$", "") + ".jsp";
			pages.keySet().stream().filter(p -> p.toString().replace('\\', '/').endsWith(tail)).forEach(h.views::add);
		}
		return h;
	}

	/** Follows the handler's main SQL into the page. Needed for lists that travel in a Map, which have no class in Java. */
	private void sqlTypes(Handler h, Path page, List<Use> uses) throws IOException {
		if (h.route == null) {
			h.route = h.finder.find(h.unit.file, h.unit.text, h.start).orElse(new Route(List.of()));
		}
		Step sql = h.route.steps().stream().filter(s -> s.kind() == Kind.TABLE).findFirst().orElse(null);
		if (sql == null || h.route.steps().stream().noneMatch(s -> s.kind() == Kind.VIEW && s.file().equals(page))) {
			return;
		}
		Mapper m = mappers.stream().filter(x -> x.file.equals(sql.file())).findFirst().orElse(null);
		String type = m == null ? null : resultType(m, sql.offset());
		if (type == null) {
			return;
		}
		for (LinkCheck.Row row : LinkCheck.check(h.route, new ProjectFacts(h.finder.root())).rows()) {
			// Rows with a place in the mapper are those that were followed from the statement to the page.
			if (row.mapper() != null) {
				String base = row.name().substring(0, row.name().indexOf('.'));
				Set<String> sources = new HashSet<>();
				uses.stream().filter(u -> u.base.equals(base)).forEach(u -> sources.add(u.source));
				if (sources.size() == 1) {
					h.fromSql.put(sources.iterator().next(), type);
				}
			}
		}
	}

	private String resultType(Mapper m, int offset) throws IOException {
		// The route counts from the file on disk, which may start with a byte order mark.
		int at = offset - (Source.read(m.file).startsWith("\uFEFF") ? 1 : 0);
		if (open.containsKey(m.file)) {
			return null;
		}
		for (Tag t : m.tags) {
			if (t.start() == at) {
				String map = t.get("resultMap");
				String type = map.isEmpty() ? t.get("resultType")
						: m.tags.stream().filter(x -> !x.closing() && x.name().equals("resultMap") && (x.get("id").equals(map) || map.equals(m.namespace + "." + x.get("id")))).map(x -> x.get("type")).findFirst().orElse("");
				return type.isEmpty() ? null : mybatisType(type);
			}
		}
		return null;
	}

	/** Pages by the handlers that show them, directly or through an include. */
	private Map<Path, Set<Handler>> shownBy(List<Handler> handlers) {
		Map<Path, Set<Handler>> all = new HashMap<>();
		handlers.forEach(h -> h.views.forEach(v -> all.computeIfAbsent(v, k -> new LinkedHashSet<>()).add(h)));
		Map<Path, Set<Path>> parts = new HashMap<>();
		Pattern include = Pattern.compile("(?:<%@\\s*include\\s+file|<jsp:include\\s+page)\\s*=\\s*[\"']([^\"'$<]+)[\"']");
		pages.forEach((p, t) -> {
			Matcher m = include.matcher(t);
			while (m.find()) {
				String target = m.group(1);
				if (target.startsWith("/")) {
					pages.keySet().stream().filter(x -> x.toString().replace('\\', '/').endsWith(target)).forEach(x -> parts.computeIfAbsent(p, k -> new HashSet<>()).add(x));
				} else if (target.matches("[\\p{L}\\p{N}_./ -]+")) {
					parts.computeIfAbsent(p, k -> new HashSet<>()).add(p.resolveSibling(target).normalize());
				}
			}
		});
		Deque<Path> open = new ArrayDeque<>(all.keySet());
		while (!open.isEmpty()) {
			Path p = open.pop();
			for (Path x : parts.getOrDefault(p, Set.of())) {
				if (pages.containsKey(x) && all.computeIfAbsent(x, k -> new LinkedHashSet<>()).addAll(all.get(p))) {
					open.push(x);
				}
			}
		}
		return all;
	}

	private static String attributeName(Type t) {
		String c = t.element() == null ? t.name() : t.element();
		c = c.substring(c.lastIndexOf('.') + 1);
		return c.isEmpty() ? "" : decapitalize(c) + (t.element() == null ? "" : "List");
	}

	/** The rule of JavaBeans and Spring: two leading capitals stay. */
	static String decapitalize(String s) {
		return s.length() > 1 && Character.isUpperCase(s.charAt(0)) && Character.isUpperCase(s.charAt(1)) || s.isEmpty() ? s : Character.toLowerCase(s.charAt(0)) + s.substring(1);
	}

	/** What the model attribute can hold in this handler. */
	private List<Type> attribute(Handler h, String name) {
		List<Type> found = new ArrayList<>();
		for (Param p : h.params == null ? List.<Param>of() : h.params) {
			String own = p.attribute() != null && !p.attribute().isEmpty() ? p.attribute() : java.get(p.type().name()) != null && p.request() == null ? attributeName(p.type()) : null;
			if (name.equals(own)) {
				found.add(p.type());
			}
		}
		String code = Source.blank(h.body, true);
		Matcher add = Pattern.compile("\\b(?:addAttribute|addObject|setAttribute|put)\\s*\\(").matcher(code);
		while (add.find()) {
			List<String> args = arguments(h.body, code, add.end());
			if (args.size() == 2 && args.get(0).equals("\"" + name + "\"")) {
				found.add(expression(h, args.get(1)));
			} else if (args.size() == 1) {
				Type t = expression(h, args.get(0));
				if (t != null && name.equals(attributeName(t))) {
					found.add(t);
				}
			}
		}
		return found;
	}

	private static List<String> arguments(String text, String code, int from) {
		List<String> all = new ArrayList<>();
		int depth = 0;
		int start = from;
		for (int i = from; i < code.length(); i++) {
			char c = code.charAt(i);
			if (depth == 0 && (c == ',' || c == ')')) {
				all.add(text.substring(start, i).strip());
				start = i + 1;
				if (c == ')') {
					break;
				}
			}
			depth += c == '(' ? 1 : c == ')' ? -1 : 0;
		}
		return all;
	}

	/** The declared type of a simple expression; null when it takes more than a look at declarations. */
	private Type expression(Handler h, String e) {
		Matcher cast = Pattern.compile("^\\(\\s*([A-Z][\\w.]*(?:\\s*<[^()]*>)?)\\s*\\)\\s*[\\w(].*", Pattern.DOTALL).matcher(e);
		if (cast.matches()) {
			return java.type(cast.group(1), h.unit);
		}
		Matcher made = Pattern.compile("^new\\s+([A-Z][\\w.]*)\\s*\\(.*", Pattern.DOTALL).matcher(e);
		if (made.matches()) {
			return java.type(made.group(1), h.unit);
		}
		if (e.matches("[a-z_]\\w*")) {
			return variable(h, e);
		}
		Matcher call = Pattern.compile("^(?:this\\s*\\.\\s*)?(\\w+)\\s*\\.\\s*(\\w+)\\s*\\(").matcher(e);
		if (call.find() && Source.close(Source.blank(e, true), call.end() - 1) == e.length()) {
			Type on = variable(h, call.group(1));
			Unit u = on == null ? null : java.get(on.name());
			return u == null ? null : java.returns(u, call.group(2));
		}
		return null;
	}

	private Type variable(Handler h, String name) {
		for (Param p : h.params == null ? List.<Param>of() : h.params) {
			if (p.name().equals(name)) {
				return p.type();
			}
		}
		Pattern declared = Pattern.compile("(?<![\\w.])((?:[a-z]\\w*\\.)*[A-Z]\\w*(?:\\s*<[^;(){}=]*>)?(?:\\s*\\[\\])?)\\s+" + Pattern.quote(name) + "\\s*[=;:]");
		for (String where : List.of(Source.blank(h.body, true), h.unit.code)) {
			Set<Type> found = new HashSet<>();
			Matcher m = declared.matcher(where);
			while (m.find()) {
				found.add(java.type(m.group(1), h.unit));
			}
			if (!found.isEmpty()) {
				return found.size() == 1 ? found.iterator().next() : null;
			}
		}
		return null;
	}

	// ---- Pages

	private void page(Path file, String text, Set<Handler> by, List<Handler> handlers, Set<String> family, String old, String now) throws IOException {
		List<Tag> tags = Markup.jsp(text);
		List<Use> uses = uses(text, old);
		for (Handler h : by) {
			sqlTypes(h, file, uses(text, null));
		}
		boolean near = by.stream().anyMatch(h -> touches(h, family));
		for (Use u : uses) {
			State s = holds(by, u.source, u.loop, family, near);
			if (s == State.YES) {
				edit(file, u.offset, old.length(), now, "JSP의 ${" + u.base + "." + old + "}");
			} else if (s == State.MAYBE) {
				doubt(file, u.offset, "‘" + u.base + "’에 담긴 값의 클래스를 확인하지 못했습니다");
			}
		}
		// Which requests this page sends its forms to.
		Set<String> addresses = new HashSet<>();
		Matcher a = Pattern.compile("/[\\w./-]+").matcher(EL.matcher(text).replaceAll(""));
		while (a.find()) {
			addresses.add(a.group());
		}
		// An address without a slash in front goes on from the one of the page; a form without any goes back to it.
		Set<String> tails = new HashSet<>();
		Matcher f = Pattern.compile("<(?:form:)?form\\b((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>").matcher(EL.matcher(text).replaceAll(""));
		while (f.find()) {
			Matcher to = Pattern.compile("\\baction\\s*=\\s*([\"'])\\s*(.*?)\\s*\\1").matcher(f.group(1));
			String action = to.find() ? to.group(2).replaceAll("[?#].*", "") : "";
			if (action.isEmpty()) {
				by.forEach(h -> addresses.add(h.url));
			} else if (action.matches("[\\w.-][\\w./-]*")) {
				tails.add("/" + action.replaceAll("^(?:\\.{1,2}/)+", ""));
			}
		}
		List<Handler> targets = handlers.stream().filter(h -> addresses.contains(h.url) || h.url != null && tails.stream().anyMatch(h.url::endsWith)).toList();
		boolean takes = targets.stream().anyMatch(h -> h.params != null && h.params.stream().anyMatch(p -> family.contains(p.type().name())));
		boolean others = targets.stream().anyMatch(h -> other(h, family, old));
		Deque<String> forms = new ArrayDeque<>();
		boolean renamed = false;
		for (Tag t : tags) {
			boolean spring = t.name().equals("form:form");
			if (spring || t.name().equals("form")) {
				if (t.closing()) {
					forms.poll();
				} else {
					forms.push(!spring ? "" : !t.get("modelAttribute").isEmpty() ? t.get("modelAttribute") : !t.get("commandName").isEmpty() ? t.get("commandName") : "command");
				}
				continue;
			}
			Attr path = t.attributes().get("path");
			String model = forms.isEmpty() ? "" : forms.peek();
			if (t.name().startsWith("form:") && path != null && !model.isEmpty() && first(path.value()).equals(old)) {
				State s = holds(by, model, false, family, near);
				renamed |= s == State.YES;
				place(file, path.offset(), s, old, now, "form의 path", "form의 ‘" + model + "’ 클래스를 확인하지 못했습니다");
			} else if (t.name().equals("spring:bind") && path != null && path.value().matches("\\w+\\." + Pattern.quote(old) + "(\\W.*)?")) {
				String base = first(path.value());
				place(file, path.offset() + base.length() + 1, holds(by, base, false, family, near), old, now, "spring:bind의 path", "‘" + base + "’의 클래스를 확인하지 못했습니다");
			}
			Attr name = t.attributes().get("name");
			if (!t.closing() && FIELDS.contains(t.name().toLowerCase(Locale.ROOT)) && name != null && first(name.value()).equals(old)) {
				State form = model.isEmpty() ? State.MAYBE : holds(by, model, false, family, near);
				boolean sure = !others && (takes && (model.isEmpty() || form == State.YES) || targets.isEmpty() && form == State.YES);
				boolean may = takes || targets.isEmpty() || form == State.YES || form == State.MAYBE && near && !model.isEmpty();
				renamed |= sure;
				place(file, name.offset(), sure ? State.YES : may ? State.MAYBE : State.NO, old, now, "입력 칸의 name",
						others ? "이 화면이 보내는 다른 요청도 같은 이름 ‘" + old + "’로 값을 받습니다" : "이 입력 칸을 받는 요청을 확인하지 못했습니다");
			}
		}
		if (renamed) {
			String shown = blankExpressions(text);
			Matcher s = Pattern.compile("(?:\\.\\s*|[?&]|ByName\\s*\\(\\s*[\"']|\\[\\s*[\"']|\\[name=[\"']?|<c:param\\s+name\\s*=\\s*[\"'])(" + Pattern.quote(old) + ")(?![\\w$])").matcher(shown);
			while (s.find()) {
				doubt(file, s.start(1), "입력 칸 이름이 바뀝니다. 이 스크립트나 주소가 같은 칸을 가리키면 함께 고쳐야 합니다");
			}
		}
	}

	private static String blankExpressions(String text) {
		return Markup.blank(Markup.blank(text, "[$#]\\{[^}]*\\}"), "<%.*?%>");
	}

	private void place(Path file, int offset, State s, String old, String now, String what, String why) {
		if (s == State.YES) {
			edit(file, offset, old.length(), now, what);
		} else if (s == State.MAYBE) {
			doubt(file, offset, why);
		}
	}

	private boolean touches(Handler h, Set<String> family) {
		if (h.params != null && h.params.stream().anyMatch(p -> family.contains(p.type().name()) || family.contains(p.type().element()))) {
			return true;
		}
		return h.fromSql.values().stream().anyMatch(family::contains) || family.stream().anyMatch(f -> {
			String simple = f.substring(f.lastIndexOf('.') + 1);
			return word(simple).matcher(h.body).find() && java.resolve(simple, h.unit).equals(f);
		});
	}

	/** Another class or a plain parameter of the request that takes the same name. */
	private boolean other(Handler h, Set<String> family, String old) {
		if (h.body.matches("(?s).*\\bgetParameter\\s*\\(\\s*\"" + Pattern.quote(old) + "\".*")) {
			return true;
		}
		return h.params != null && h.params.stream().anyMatch(p -> old.equals(p.request()) || p.request() == null && !family.contains(p.type().name()) && (p.type().name().endsWith("Map") && p.request() != null || java.has(p.type().name(), old)));
	}

	/** Whether the attribute holds the class in every request that shows the page. */
	private State holds(Set<Handler> by, String source, boolean loop, Set<String> family, boolean near) {
		boolean yes = false;
		boolean unknown = false;
		boolean no = false;
		for (Handler h : by) {
			List<Type> types = attribute(h, source);
			if (types.isEmpty() && !h.fromSql.containsKey(source)) {
				unknown = true;
			}
			for (Type t : types.isEmpty() ? Collections.singletonList((Type) null) : types) {
				String c = t == null ? null : loop ? t.element() : t.name();
				boolean open = c == null || c.matches("(?:.*\\.)?(Object|Map|HashMap|List|ArrayList|Collection)");
				if (open) {
					c = h.fromSql.get(source);
				}
				if (c == null || c.equals(UNKNOWN)) {
					unknown = true;
				} else if (family.contains(c)) {
					yes = true;
				} else {
					no = true;
				}
			}
		}
		return yes && !unknown && !no ? State.YES : yes || unknown && near ? State.MAYBE : State.NO;
	}

	/** Reads of {@code base.name}, or of any name when it is null, with the list that the base runs through. */
	private static List<Use> uses(String jsp, String name) {
		record Loop(String var, String source) {
		}
		String text = Markup.blank(jsp, "<%.*?%>");
		TreeMap<Integer, Loop> marks = new TreeMap<>();
		Matcher l = Pattern.compile("<(/?)c:forEach\\b((?:[^>\"']|\"[^\"]*\"|'[^']*'){0,60})>").matcher(text);
		while (l.find()) {
			if (!l.group(1).isEmpty()) {
				marks.put(l.start(), new Loop(null, null));
			} else if (!l.group(2).endsWith("/")) {
				Map<String, String> a = LinkCheck.attributes(l.group(2));
				Matcher items = Pattern.compile("\\s*[$#]\\{\\s*(\\w+)\\s*\\}\\s*").matcher(a.getOrDefault("items", ""));
				marks.put(l.end(), new Loop(a.getOrDefault("var", ""), items.matches() ? items.group(1) : UNKNOWN));
			}
		}
		List<Use> found = new ArrayList<>();
		Pattern read = Pattern.compile("(?<![\\w.\\])])([A-Za-z_]\\w*)\\s*(?:\\.\\s*(" + (name == null ? "\\w+" : Pattern.quote(name)) + ")(?![\\w$]|\\s*\\()|\\[\\s*['\"](" + (name == null ? "\\w+" : Pattern.quote(name)) + ")['\"]\\s*\\])");
		Matcher el = EL.matcher(text);
		while (el.find()) {
			Deque<Loop> open = new ArrayDeque<>();
			for (Loop x : marks.headMap(el.start(), true).values()) {
				if (x.var != null) {
					open.push(x);
				} else {
					open.poll();
				}
			}
			// Keep the key in base['name']; other quoted text is no name.
			String code = Pattern.compile("(\\[\\s*)?(?:'[^']*'|\"[^\"]*\")").matcher(el.group(1)).replaceAll(q -> q.group(1) != null ? Matcher.quoteReplacement(q.group()) : " ".repeat(q.group().length()));
			Matcher n = read.matcher(code);
			while (n.find()) {
				String base = n.group(1);
				Loop in = open.stream().filter(x -> x.var.equals(base)).findFirst().orElse(null);
				if (in == null && Set.of("param", "requestScope", "sessionScope", "paramValues", "applicationScope", "pageScope", "header", "cookie", "initParam").contains(base)) {
					continue;
				}
				found.add(new Use(base, in == null ? base : in.source, in != null, el.start(1) + (n.group(2) != null ? n.start(2) : n.start(3))));
			}
		}
		return found;
	}

	// ---- Mapper methods and class names

	/** A method of the mapper interface {@code owner} gets a new name. */
	Plan method(String owner, String old, String now) {
		reset();
		boolean used = false;
		for (Mapper m : mappers) {
			stopIfCancelled();
			for (Tag t : m.tags) {
				if (t.closing()) {
					continue;
				}
				if (m.namespace.equals(owner) && STATEMENTS.contains(t.name()) && t.get("id").equals(old)) {
					edit(m.file, t.attributes().get("id").offset(), old.length(), now, "SQL의 id");
					used = true;
				}
				Attr s = t.attributes().get("select");
				if (s != null && (s.value().equals(owner + "." + old) || s.value().equals(old) && m.namespace.equals(owner))) {
					edit(m.file, s.offset() + s.value().length() - old.length(), old.length(), now, "다른 SQL을 부르는 select");
				}
			}
		}
		if (used) {
			strings(owner + "." + old, "", s -> owner + "." + now, "Java 문자열의 SQL 이름");
		}
		return plan();
	}

	/** String literals that are {@code start}, or continue after it with {@code more}. */
	private void strings(String start, String more, java.util.function.UnaryOperator<String> change, String what) {
		Pattern p = Pattern.compile("\"(" + Pattern.quote(start) + more + ")\"");
		for (Unit u : java.all()) {
			if (u.plain.contains(start)) {
				Matcher m = p.matcher(u.plain);
				while (m.find()) {
					edit(u.file, m.start(1), m.group(1).length(), change.apply(m.group(1)), what);
				}
			}
		}
	}

	/** A class gets a new full name, by a rename or a move. */
	Plan type(String old, String now) {
		reset();
		classRenamed(old, now);
		return plan();
	}

	private void classRenamed(String old, String now) {
		String simple = old.substring(old.lastIndexOf('.') + 1);
		String next = now.substring(now.lastIndexOf('.') + 1);
		Unit u = java.get(old);
		boolean fixedAlias = aliases.containsValue(old) || u != null && u.code.contains("@Alias");
		boolean only = java.named(simple).size() == 1 && u != null;
		boolean namespace = false;
		for (Mapper m : mappers) {
			stopIfCancelled();
			namespace |= m.namespace.equals(old);
			classNames(m.file, m.tags, old, now);
			for (Tag t : simple.equals(next) || fixedAlias || !only ? List.<Tag>of() : m.tags) {
				t.attributes().forEach((k, a) -> {
					// The short name is an alias that MyBatis makes from the class name when it scans a package.
					if (TYPE_ATTRIBUTES.contains(k) && a.value().equalsIgnoreCase(simple) && !aliases.containsKey(simple.toLowerCase(Locale.ROOT))) {
						if (aliasesByName) {
							edit(m.file, a.offset(), a.value().length(), next, "클래스의 짧은 이름");
						} else {
							doubt(m.file, a.offset(), "짧은 클래스 이름이 어디에서 등록되는지 확인하지 못했습니다");
						}
					}
				});
			}
		}
		for (var c : configs.entrySet()) {
			classNames(c.getKey(), Markup.xml(c.getValue()), old, now);
		}
		if (namespace) {
			strings(old + ".", "\\w+", s -> now + s.substring(old.length()), "Java 문자열의 매퍼 이름");
		}
	}

	/** Every class directly in the package moves to the new one. */
	Plan pack(String old, String now) {
		reset();
		List<Unit> inside = java.all().stream().filter(u -> u.pkg.equals(old)).toList();
		for (Unit u : inside) {
			classRenamed(u.full(), now.isEmpty() ? u.name : now + "." + u.name);
		}
		configs.forEach((file, t) -> {
			for (Tag g : Markup.xml(t)) {
				if (g.name().equals("package") && !inside.isEmpty() && (g.get("name").equals(old) || old.startsWith(g.get("name") + "."))) {
					doubt(file, g.attributes().get("name").offset(), "이 설정이 옛 패키지에서 클래스를 찾습니다");
				}
			}
		});
		return plan();
	}

	private void classNames(Path file, List<Tag> tags, String old, String now) {
		for (Tag t : tags) {
			t.attributes().forEach((k, a) -> {
				String v = a.value();
				boolean type = (TYPE_ATTRIBUTES.contains(k) || k.equals("typeHandler") || k.equals("class") && t.name().equals("mapper") || k.equals("handler") && t.name().equals("typeHandler"))
						&& (v.equals(old) || v.startsWith(old + "$") || v.equals(old + "[]"));
				boolean name = k.equals("namespace") && v.equals(old);
				boolean reference = REFERENCES.contains(k) && v.startsWith(old + ".") && v.indexOf('.', old.length() + 1) < 0;
				if (type || name || reference) {
					edit(file, a.offset(), old.length(), now, name ? "매퍼의 namespace" : "매퍼의 " + k);
				}
			});
		}
	}
}
