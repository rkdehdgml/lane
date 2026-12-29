package lane;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import lane.Route.Kind;
import lane.Route.Step;

/**
 * Compares the names a JSP reads with what the MyBatis statement of the same request returns. A name counts as missing only when everything that could supply it
 * was read and understood; otherwise the row says that it could not be checked.
 */
final class LinkCheck {
	enum State {
		OK("맞음"), MISSING("없음"), UNKNOWN("확인 불가");

		final String label;

		State(String label) {
			this.label = label;
		}
	}

	record Place(Path file, int offset) {
	}

	/** One name of the JSP. {@code result}, {@code column} and the places are empty or null when unknown. */
	record Row(State state, String name, String result, String column, String note, Place jsp, Place mapper) {
	}

	/** {@code message} explains an empty list of rows. */
	record Report(String title, List<Row> rows, String message) {
		long count(State s) {
			return rows.stream().filter(r -> r.state == s).count();
		}
	}

	/** One use of {@code base.name} in the JSP; {@code source} is the model attribute behind {@code base}. */
	private record Use(String base, String name, String source, int offset) {
	}

	/** A column a SELECT returns, and the table column it comes straight from, if it does. */
	record Column(String label, String origin) {
	}

	/** {@code complete} is false when part of the list could not be read, such as {@code *} on a table. */
	record Columns(List<Column> list, boolean complete) {
		Column find(String label) {
			return list.stream().filter(c -> c.label.equalsIgnoreCase(label)).findFirst().orElse(null);
		}

		Column camel(String property) {
			return list.stream().filter(c -> c.label.replace("_", "").equalsIgnoreCase(property)).findFirst().orElse(null);
		}
	}

	private record Mapped(String column, int offset) {
	}

	private static final class ResultMap {
		final Map<String, Mapped> properties = new HashMap<>();
		boolean complete = true;
		boolean nested;
	}

	private static final Pattern EL = Pattern.compile("[$#]\\{([^}]*)\\}");
	private static final Pattern LOOP = Pattern.compile("<(/?)c:forEach\\b((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>");
	private static final Pattern ATTRIBUTE = Pattern.compile("([\\w-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')");
	private static final Set<String> SCALARS = Set.of("int", "integer", "long", "string", "double", "float", "boolean", "short", "byte", "bigdecimal", "decimal", "date", "object");

	private final ProjectFacts facts;
	private final Path mapperFile;
	private final Path jspFile;
	private final String controller;
	private final String service;
	private final String mapperMethod;
	private final String serviceMethod;
	private final int controllerAt;
	private final int serviceAt;
	private final List<String> javaTexts = new ArrayList<>();

	private LinkCheck(Route route, ProjectFacts facts) throws IOException {
		this.facts = facts;
		Step c = step(route, Kind.CONTROLLER);
		Step s = step(route, Kind.SERVICE);
		Step m = step(route, Kind.MAPPER);
		mapperFile = step(route, Kind.TABLE).file();
		jspFile = step(route, Kind.VIEW).file();
		controller = java(c);
		service = java(s);
		controllerAt = c == null ? 0 : c.offset();
		serviceAt = s == null ? 0 : s.offset();
		serviceMethod = methodName(service, serviceAt);
		mapperMethod = m == null ? "" : methodName(java(m), m.offset());
	}

	private String java(Step s) throws IOException {
		if (s == null) {
			return "";
		}
		String t = Source.blank(Source.read(s.file()), false);
		javaTexts.add(t);
		return t;
	}

	private static Step step(Route r, Kind k) {
		return r.steps().stream().filter(s -> s.kind() == k).findFirst().orElse(null);
	}

	/** Compares one request. Reads files: do not call it on the UI thread. */
	static Report check(Route route, ProjectFacts facts) throws IOException {
		String title = route.steps().get(0).label();
		if (step(route, Kind.VIEW) == null) {
			return new Report(title, List.of(), "이 요청이 여는 화면 파일을 찾지 못했습니다.");
		}
		if (step(route, Kind.TABLE) == null) {
			return new Report(title, List.of(), "이 요청이 쓰는 매퍼 XML을 찾지 못했습니다.");
		}
		if (!step(route, Kind.VIEW).file().toString().endsWith(".jsp")) {
			return new Report(title, List.of(), "JSP가 아닌 화면은 검사하지 않습니다.");
		}
		List<Row> rows = new LinkCheck(route, facts).rows(step(route, Kind.TABLE).offset());
		return new Report(title, rows, rows.isEmpty() ? "이 JSP에서 SQL 결과를 쓰는 곳을 찾지 못했습니다." : "");
	}

	private List<Row> rows(int statementAt) throws IOException {
		String xml = blankXmlComments(Source.read(mapperFile));
		String jsp = blankJspComments(Source.read(jspFile));
		Matcher tag = Pattern.compile("<(\\w+)\\b((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>").matcher(xml).region(Math.min(statementAt, xml.length()), xml.length());
		boolean select = tag.lookingAt() && tag.group(1).equals("select");
		int end = select ? xml.indexOf("</select", tag.end()) : -1;
		Map<String, String> attributes = select ? attributes(tag.group(2)) : Map.of();
		Columns columns = end < 0 ? new Columns(List.of(), false) : Sql.columns(expand(xml, xml.substring(tag.end(), end)));
		Map<String, Boolean> fromStatement = new HashMap<>();
		List<Row> rows = new ArrayList<>();
		for (Use u : uses(jsp)) {
			boolean linked = select && fromStatement.computeIfAbsent(u.source, this::comesFromStatement);
			Place at = new Place(jspFile, u.offset);
			String name = u.base + "." + u.name;
			if (linked) {
				rows.add(row(u.name, name, at, xml, statementAt, attributes, columns));
			} else if (!u.base.equals(u.source)) {
				// Only loops are listed when the origin is unknown: single model objects are mostly search conditions and paging.
				rows.add(new Row(State.UNKNOWN, name, "", "", u.source + "이(가) 이 SQL의 결과인지 확인하지 못했습니다", at, null));
			}
		}
		return rows;
	}

	private Row row(String property, String name, Place jsp, String xml, int statementAt, Map<String, String> statement, Columns columns) throws IOException {
		Place sql = new Place(mapperFile, statementAt);
		String map = statement.get("resultMap");
		if (map != null) {
			ResultMap rm = resultMap(xml, map, new HashSet<>());
			Mapped m = rm.properties.get(property);
			if (m != null) {
				Place at = new Place(mapperFile, m.offset);
				if (m.column.isEmpty()) {
					return new Row(State.OK, name, property, "", "묶음 결과로 연결됨", jsp, at);
				}
				Column c = columns.find(m.column);
				if (c != null) {
					return column(name, property, c, jsp, at);
				}
				return columns.complete ? new Row(State.MISSING, name, property, m.column, "SQL이 이 컬럼을 조회하지 않음", jsp, at)
						: new Row(State.UNKNOWN, name, property, m.column, "SQL의 컬럼 목록을 모두 읽지 못했습니다", jsp, at);
			}
			if (!rm.complete) {
				return new Row(State.UNKNOWN, name, "", "", "resultMap을 모두 읽지 못했습니다", jsp, sql);
			}
			return unmapped(property, name, jsp, sql, columns, rm.nested || "NONE".equals(facts.autoMapping) ? Boolean.FALSE : null, "resultMap에 추가 필요");
		}
		String type = statement.getOrDefault("resultType", "");
		String full = facts.aliases.getOrDefault(type.toLowerCase(Locale.ROOT), type);
		String simple = full.substring(full.lastIndexOf('.') + 1);
		if (simple.equals("EgovMap") || type.equals("egovMap")) {
			// EgovMap turns every column label into camel case itself.
			Column c = columns.list.stream().filter(x -> camelCase(x.label).equals(property)).findFirst().orElse(null);
			return c != null ? column(name, property, c, jsp, sql) : absent(property, name, jsp, sql, columns, "SQL 결과에 추가 필요");
		}
		if (simple.toLowerCase(Locale.ROOT).matches("(linked)?(hash)?map")) {
			Column c = columns.find(property);
			return c != null ? new Row(State.UNKNOWN, name, c.label, c.origin, "Map 결과는 DB에 따라 이름의 대소문자가 달라집니다", jsp, sql)
					: absent(property, name, jsp, sql, columns, "SQL 결과에 추가 필요");
		}
		if (simple.isEmpty() || SCALARS.contains(simple.toLowerCase(Locale.ROOT).replace("_", ""))) {
			return new Row(State.UNKNOWN, name, "", "", "SQL 결과 형식에서 이름을 알 수 없습니다", jsp, sql);
		}
		return unmapped(property, name, jsp, sql, columns, null, "SQL 결과에 추가 필요");
	}

	/** A property without its own mapping line: MyBatis may still fill it from a column of the same name. {@code auto} false means that it never does. */
	private Row unmapped(String property, String name, Place jsp, Place sql, Columns columns, Boolean auto, String advice) throws IOException {
		Column same = columns.find(property);
		Column camel = same != null ? same : columns.camel(property);
		if (auto == null && same != null) {
			return column(name, property, same, jsp, sql);
		}
		// Nothing written anywhere means MyBatis' own default, false; only files that disagree leave it open.
		if (auto == null && camel != null && (facts.camelCase == Boolean.TRUE || facts.camelCase == null && facts.settled)) {
			return facts.camelCase == Boolean.TRUE ? column(name, property, camel, jsp, sql)
					: new Row(State.UNKNOWN, name, "", shown(camel), "mapUnderscoreToCamelCase 설정이 파일마다 다릅니다", jsp, sql);
		}
		return absent(property, name, jsp, sql, columns, camel == null ? "SQL과 매퍼 결과에 추가 필요" : advice);
	}

	/** Decides between missing and unknown for a name the statement does not seem to return. */
	private Row absent(String property, String name, Place jsp, Place sql, Columns columns, String advice) {
		String cap = Character.toUpperCase(property.charAt(0)) + property.substring(1);
		Pattern set = Pattern.compile("\\.\\s*(?:set" + Pattern.quote(cap) + "\\s*\\(|put\\s*\\(\\s*\"" + Pattern.quote(property) + "\")");
		if (javaTexts.stream().anyMatch(t -> set.matcher(t).find())) {
			return new Row(State.UNKNOWN, name, "", "", "매퍼 결과에 없고 Java 코드에서 값을 넣습니다", jsp, sql);
		}
		Column hint = columns.camel(property);
		if (!columns.complete && hint == null) {
			return new Row(State.UNKNOWN, name, "", "", "SQL의 컬럼 목록을 모두 읽지 못했습니다", jsp, sql);
		}
		return facts.computed(property) ? new Row(State.UNKNOWN, name, "", "", "매퍼 결과에 없고 VO의 메서드가 계산할 수 있습니다", jsp, sql)
				: new Row(State.MISSING, name, "없음", hint == null ? "" : shown(hint), advice, jsp, sql);
	}

	private Row column(String name, String property, Column c, Place jsp, Place at) {
		int dot = c.origin.lastIndexOf('.');
		Set<String> known = dot < 0 ? null : facts.tables.get(c.origin.substring(0, dot).toUpperCase(Locale.ROOT));
		if (known != null && !known.contains(c.origin.substring(dot + 1).toUpperCase(Locale.ROOT))) {
			return new Row(State.UNKNOWN, name, property, c.origin, "테이블을 만드는 SQL 파일에 이 컬럼이 없습니다", jsp, at);
		}
		return new Row(State.OK, name, property, shown(c), "", jsp, at);
	}

	private static String shown(Column c) {
		return c.origin.isEmpty() ? c.label + " (계산한 값)" : c.origin;
	}

	// ---- JSP

	/** Every distinct name read from a loop variable or a model object, in the order of the page. */
	private static List<Use> uses(String jsp) {
		record Loop(String var, String source) {
		}
		record Mark(int at, Loop loop) {
		}
		List<Mark> marks = new ArrayList<>();
		Matcher l = LOOP.matcher(jsp);
		while (l.find()) {
			if (l.group(1).isEmpty()) {
				Map<String, String> a = attributes(l.group(2));
				Matcher items = Pattern.compile("\\s*[$#]\\{\\s*([\\w.]+)\\s*\\}\\s*").matcher(a.getOrDefault("items", ""));
				if (!l.group(2).endsWith("/")) {
					marks.add(new Mark(l.end(), new Loop(a.getOrDefault("var", ""), items.matches() ? items.group(1) : a.getOrDefault("items", ""))));
				}
			} else {
				marks.add(new Mark(l.start(), null));
			}
		}
		Map<String, Use> found = new LinkedHashMap<>();
		Deque<Loop> open = new ArrayDeque<>();
		int next = 0;
		Matcher el = EL.matcher(jsp);
		while (el.find()) {
			for (; next < marks.size() && marks.get(next).at <= el.start(); next++) {
				if (marks.get(next).loop != null) {
					open.push(marks.get(next).loop);
				} else if (!open.isEmpty()) {
					open.pop();
				}
			}
			// Text inside quotes is not a name, except the key in base['name'].
			String code = blankQuoted(el.group(1));
			Matcher n = Pattern.compile("(?<![\\w.\\]])([A-Za-z_]\\w*)\\s*(?:\\.\\s*([A-Za-z_]\\w*)(?!\\w|\\s*\\()|\\[\\s*['\"](\\w+)['\"]\\s*\\])").matcher(code);
			while (n.find()) {
				String base = n.group(1);
				String name = n.group(2) != null ? n.group(2) : n.group(3);
				String source = open.stream().filter(x -> x.var.equals(base)).map(Loop::source).findFirst().orElse(base);
				found.putIfAbsent(source + "\n" + base + "." + name, new Use(base, name, source, el.start(1) + n.start(1)));
			}
		}
		return List.copyOf(found.values());
	}

	private static String blankQuoted(String el) {
		var b = new StringBuilder(el);
		Matcher q = Pattern.compile("(\\[\\s*)?(?:'[^']*'|\"[^\"]*\")").matcher(el);
		while (q.find()) {
			if (q.group(1) == null) {
				for (int i = q.start(); i < q.end(); i++) {
					b.setCharAt(i, ' ');
				}
			}
		}
		return b.toString();
	}

	// ---- Java: does a model attribute hold the result of the mapper statement?

	private boolean comesFromStatement(String attribute) {
		String body = body(controller, controllerAt);
		if (!attribute.matches("\\w+")) {
			return false;
		}
		Matcher add = Pattern.compile("\\b(?:addAttribute|addObject|setAttribute|put)\\s*\\(\\s*\"" + attribute + "\"\\s*,").matcher(body);
		boolean found = false;
		while (add.find()) {
			found |= traced(body, argument(body, add.end()), attribute, true, 0);
		}
		Matcher all = Pattern.compile("\\b(?:addAllAttributes|addAllObjects|mergeAttributes)\\s*\\(").matcher(body);
		while (all.find()) {
			found |= traced(body, argument(body, all.end()) + ".get(\"" + attribute + "\")", attribute, true, 0);
		}
		return found;
	}

	/** Follows an expression through local variables to a call of the service or mapper method of this route. */
	private boolean traced(String body, String expression, String key, boolean inController, int depth) {
		if (depth > 4) {
			return false;
		}
		Matcher get = Pattern.compile("\\.\\s*get\\s*\\(\\s*\"(\\w+)\"\\s*\\)").matcher(expression);
		String wanted = get.find() ? get.group(1) : null;
		if (!mapperMethod.isEmpty() && calls(expression, mapperMethod) && (!inController || service.isEmpty())) {
			return true;
		}
		if (inController && !service.isEmpty() && calls(expression, serviceMethod)) {
			return serviceReturns(wanted);
		}
		Matcher id = Pattern.compile("(?<![\\w.\"])([a-z_]\\w*)\\b(?!\\s*\\()").matcher(expression);
		while (id.find()) {
			String v = id.group(1);
			Matcher put = wanted == null ? null : Pattern.compile("\\b" + v + "\\s*\\.\\s*put\\s*\\(\\s*\"" + wanted + "\"\\s*,").matcher(body);
			if (put != null && put.find()) {
				return traced(body, argument(body, put.end()), key, inController, depth + 1);
			}
			Matcher set = Pattern.compile("\\b" + v + "\\s*=(?!=)\\s*([^;]+);").matcher(body);
			while (set.find()) {
				String value = set.group(1) + (wanted == null ? "" : ".get(\"" + wanted + "\")");
				if (!value.equals(expression) && traced(body, value, key, inController, depth + 1)) {
					return true;
				}
			}
		}
		return false;
	}

	/** Whether the service returns the statement's rows, under {@code key} when it returns a map. */
	private boolean serviceReturns(String key) {
		String body = body(service, serviceAt);
		Matcher r = Pattern.compile("\\breturn\\s+([^;]+);").matcher(body);
		while (r.find()) {
			if (traced(body, r.group(1) + (key == null ? "" : ".get(\"" + key + "\")"), key, false, 0)) {
				return true;
			}
		}
		return false;
	}

	private static boolean calls(String expression, String method) {
		return !method.isEmpty() && Pattern.compile("\\." + "\\s*" + method + "\\s*\\(").matcher(expression).find();
	}

	private static String methodName(String text, int at) {
		Matcher m = Pattern.compile("\\W*(\\w+)\\s*\\(").matcher(text);
		return !text.isEmpty() && m.region(Math.min(at, text.length()), text.length()).lookingAt() ? m.group(1) : "";
	}

	/** The body of the method that starts at {@code at}, which may be its first annotation. */
	private static String body(String text, int at) {
		String code = Source.blank(text, true);
		for (int i = at; i < code.length(); i++) {
			switch (code.charAt(i)) {
			case '(' -> i = Source.close(code, i) - 1;
			case ';' -> {
				return "";
			}
			case '{' -> {
				return text.substring(i, Source.close(code, i));
			}
			default -> {
				// Part of the signature.
			}
			}
		}
		return "";
	}

	/** The text from {@code from} to the comma or bracket that ends the argument. */
	private static String argument(String text, int from) {
		String code = Source.blank(text, true);
		int depth = 0;
		for (int i = from; i < code.length(); i++) {
			char c = code.charAt(i);
			if (c == '(') {
				depth++;
			} else if (c == ')' && depth-- == 0 || c == ',' && depth == 0) {
				return text.substring(from, i);
			}
		}
		return "";
	}

	// ---- Mapper XML

	private static ResultMap resultMap(String xml, String id, Set<String> seen) {
		var rm = new ResultMap();
		String local = id.substring(id.lastIndexOf('.') + 1);
		Matcher ns = RouteFinder.NAMESPACE.matcher(xml);
		boolean here = local.equals(id) || ns.find() && id.equals(ns.group(1) + "." + local);
		Matcher open = Pattern.compile("<resultMap\\b([^>]*)>").matcher(xml);
		Map<String, String> a = null;
		while (here && seen.add(id) && open.find()) {
			if (local.equals(attributes(open.group(1)).get("id"))) {
				a = attributes(open.group(1));
				break;
			}
		}
		if (a == null) {
			rm.complete = false;
			return rm;
		}
		if (a.containsKey("extends")) {
			ResultMap base = resultMap(xml, a.get("extends"), seen);
			rm.properties.putAll(base.properties);
			rm.complete = base.complete;
			rm.nested = base.nested;
		}
		int end = open.group(1).endsWith("/") ? open.end() : xml.indexOf("</resultMap", open.end());
		Matcher t = Pattern.compile("<(/?)(id|result|association|collection|idArg|arg|discriminator|case)\\b((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>").matcher(xml).region(open.end(), end < 0 ? xml.length() : end);
		int depth = 0;
		while (t.find()) {
			String tag = t.group(2);
			boolean group = tag.equals("association") || tag.equals("collection");
			if (!t.group(1).isEmpty()) {
				depth -= group ? 1 : 0;
				continue;
			}
			Map<String, String> x = attributes(t.group(3));
			if (tag.equals("discriminator")) {
				rm.complete = false;
			}
			String property = x.getOrDefault("property", x.getOrDefault("name", ""));
			if (depth == 0 && !property.isEmpty()) {
				rm.properties.put(property.replaceAll("\\..*", ""), new Mapped(group || property.contains(".") ? "" : x.getOrDefault("column", ""), t.start()));
			} else if (depth == 0 && tag.endsWith("rg")) {
				// A constructor argument without a name could fill any property.
				rm.complete = false;
			}
			if (group) {
				rm.nested = true;
				depth += t.group(3).endsWith("/") ? 0 : 1;
			}
		}
		return rm;
	}

	/** Puts the {@code <sql>} fragments of the same file in place of {@code <include>}, then removes the remaining tags. */
	private static String expand(String xml, String statement) {
		String s = statement;
		for (int round = 0; round < 5 && s.contains("<include"); round++) {
			Matcher m = Pattern.compile("<include\\b([^>]*?)(?:/>|>.*?</include>)", Pattern.DOTALL).matcher(s);
			var out = new StringBuilder();
			while (m.find()) {
				String id = attributes(m.group(1)).getOrDefault("refid", "");
				Matcher f = Pattern.compile("<sql\\b[^>]*\\bid\\s*=\\s*\"" + Pattern.quote(id.substring(id.lastIndexOf('.') + 1)) + "\"[^>]*>(.*?)</sql>", Pattern.DOTALL).matcher(xml);
				m.appendReplacement(out, Matcher.quoteReplacement(f.find() ? f.group(1) : " " + Sql.UNREADABLE + " "));
			}
			s = m.appendTail(out).toString();
		}
		s = s.replaceAll("(?s)<selectKey\\b.*?</selectKey>", " ").replaceAll("(?s)<!\\[CDATA\\[(.*?)\\]\\]>", "$1").replaceAll("</?(?:if|where|set|trim|choose|when|otherwise|foreach|bind|include)\\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*>", " ");
		return s.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
	}

	static Map<String, String> attributes(String tag) {
		Map<String, String> all = new HashMap<>();
		Matcher m = ATTRIBUTE.matcher(tag);
		while (m.find()) {
			all.putIfAbsent(m.group(1), m.group(2) != null ? m.group(2) : m.group(3));
		}
		return all;
	}

	static String blankXmlComments(String xml) {
		return blank(xml, Pattern.compile("<!--.*?-->", Pattern.DOTALL));
	}

	/** HTML comments stay: the server still evaluates the expressions in them. */
	private static String blankJspComments(String jsp) {
		return blank(jsp, Pattern.compile("<%--.*?--%>", Pattern.DOTALL));
	}

	private static String blank(String text, Pattern what) {
		return what.matcher(text).replaceAll(m -> Matcher.quoteReplacement(m.group().replaceAll("[^\\n]", " ")));
	}

	/** EgovMap's rule: lower case, and a capital after each underscore. A label without underscores that starts in lower case stays as it is. */
	static String camelCase(String label) {
		if (label.indexOf('_') < 0 && Character.isLowerCase(label.charAt(0))) {
			return label;
		}
		var b = new StringBuilder();
		boolean up = false;
		for (char c : label.toCharArray()) {
			if (c == '_') {
				up = true;
			} else {
				b.append(up ? Character.toUpperCase(c) : Character.toLowerCase(c));
				up = false;
			}
		}
		return b.toString();
	}

	/** Reads the column list of a SELECT without a full SQL parser. What it does not understand makes the list incomplete. */
	static final class Sql {
		/** Stands for a fragment that was not found. */
		static final String UNREADABLE = "${?}";
		private static final Pattern WORD = Pattern.compile("[\\p{L}_\"`\\[][\\p{L}\\p{N}_$#.\"`\\]]*|[(),]|'(?:[^']|'')*'|\\S", Pattern.UNICODE_CASE);
		private static final Set<String> END = Set.of("WHERE", "GROUP", "ORDER", "HAVING", "LIMIT", "OFFSET", "FETCH", "UNION", "MINUS", "EXCEPT", "INTERSECT", "START", "CONNECT", "FOR");
		private static final Set<String> NOT_ALIAS = Set.of("ON", "USING", "LEFT", "RIGHT", "INNER", "OUTER", "FULL", "CROSS", "NATURAL", "JOIN", "WITH", "PARTITION");

		private Sql() {
		}

		static Columns columns(String sql) {
			String plain = sql.replaceAll("(?s)/\\*.*?\\*/", " ").replaceAll("--[^\\n]*", " ");
			List<String> t = new ArrayList<>();
			Matcher m = WORD.matcher(plain);
			while (m.find()) {
				t.add(m.group());
			}
			return columns(t);
		}

		private static Columns columns(List<String> t) {
			int select = top(t, 0, Set.of("SELECT"));
			if (select < 0) {
				// The whole query may stand in brackets.
				return !t.isEmpty() && t.get(0).equals("(") ? columns(t.subList(1, Math.max(1, close(t, 0)))) : new Columns(List.of(), false);
			}
			int from = top(t, select + 1, Set.of("FROM"));
			int listEnd = from < 0 ? t.size() : from;
			int end = from < 0 ? t.size() : top(t, from + 1, END);
			end = end < 0 ? t.size() : end;
			boolean complete = select == 0;
			// A second SELECT that no UNION introduces comes from dynamic tags: only one of them runs.
			int again = top(t, select + 1, Set.of("SELECT"));
			if (again > 0 && !t.subList(select, again).stream().map(Sql::upper).anyMatch(Set.of("UNION", "MINUS", "EXCEPT", "INTERSECT")::contains)) {
				complete = false;
			}
			Map<String, Object> sources = from < 0 ? Map.of() : sources(t.subList(from + 1, end));
			List<Column> list = new ArrayList<>();
			for (List<String> item : split(t.subList(select + 1, listEnd))) {
				complete &= item(item, sources, list);
			}
			return new Columns(list, complete);
		}

		/** Adds the columns of one entry of the list; false when it cannot tell which they are. */
		private static boolean item(List<String> words, Map<String, Object> sources, List<Column> list) {
			List<String> w = words;
			while (!w.isEmpty() && Set.of("DISTINCT", "ALL", "SQL_CALC_FOUND_ROWS").contains(upper(w.get(0)))) {
				w = w.subList(1, w.size());
			}
			if (w.isEmpty()) {
				return true;
			}
			String last = w.get(w.size() - 1);
			if (last.equals("*")) {
				String alias = w.size() == 2 ? upper(w.get(0).replaceAll("\\.$", "")) : null;
				if (w.size() > 2) {
					return false;
				}
				boolean known = !sources.isEmpty();
				for (var s : sources.entrySet()) {
					if (alias == null || alias.equals(s.getKey())) {
						if (s.getValue() instanceof Columns c) {
							list.addAll(c.list);
							known &= c.complete;
						} else {
							known = false;
						}
					}
				}
				return known && (alias == null || sources.containsKey(alias));
			}
			String label = last.substring(last.lastIndexOf('.') + 1).replaceAll("[\"`\\[\\]]", "");
			boolean name = label.matches("[\\p{L}_][\\p{L}\\p{N}_$#]*") && !upper(last).equals("END") && !last.startsWith("'");
			if (!name) {
				// An expression without a name cannot fill a property; an inserted text could be anything.
				return w.stream().noneMatch(x -> x.equals("$")) && !w.contains("{");
			}
			boolean direct = w.size() == 1 || w.size() == 2 || w.size() == 3 && upper(w.get(1)).equals("AS");
			list.add(new Column(label, direct && w.get(0).matches("[\\p{L}_\"`].*") ? origin(w.get(0).replaceAll("[\"`]", ""), sources) : ""));
			return true;
		}

		private static String origin(String reference, Map<String, Object> sources) {
			int dot = reference.lastIndexOf('.');
			String column = reference.substring(dot + 1);
			Object s = dot < 0 ? sources.size() == 1 ? sources.values().iterator().next() : null : sources.get(upper(reference.substring(0, dot)));
			if (s instanceof Columns c) {
				Column inner = c.find(column);
				return inner == null ? "" : inner.origin;
			}
			return s == null ? column : s + "." + column;
		}

		/** Alias to table name, or to the columns of a subquery. */
		private static Map<String, Object> sources(List<String> t) {
			Map<String, Object> all = new LinkedHashMap<>();
			boolean expect = true;
			for (int i = 0; i < t.size(); i++) {
				String w = t.get(i);
				if (w.equals(",") || upper(w).equals("JOIN")) {
					expect = true;
				} else if (expect && !upper(w).equals("LATERAL")) {
					expect = false;
					Object what = w.replaceAll("[\"`]", "");
					if (w.equals("(")) {
						int end = close(t, i);
						what = columns(t.subList(i + 1, end));
						i = end;
					}
					int a = i + 1 < t.size() && upper(t.get(i + 1)).equals("AS") ? i + 2 : i + 1;
					boolean alias = a < t.size() && t.get(a).matches("[\\p{L}_\"`][\\p{L}\\p{N}_$#\"`]*") && !NOT_ALIAS.contains(upper(t.get(a)));
					String table = what instanceof String s ? s.substring(s.lastIndexOf('.') + 1) : "";
					all.put(alias ? upper(t.get(a).replaceAll("[\"`]", "")) : table.isEmpty() ? "?" + i : upper(table), what instanceof String ? table : what);
					i = alias ? a : i;
				} else if (w.equals("(")) {
					i = close(t, i);
				}
			}
			return all;
		}

		private static List<List<String>> split(List<String> t) {
			List<List<String>> parts = new ArrayList<>();
			int from = 0;
			for (int i = 0; i < t.size(); i++) {
				if (t.get(i).equals("(")) {
					i = close(t, i);
				} else if (t.get(i).equals(",")) {
					parts.add(t.subList(from, i));
					from = i + 1;
				}
			}
			parts.add(t.subList(Math.min(from, t.size()), t.size()));
			return parts;
		}

		private static int top(List<String> t, int from, Set<String> words) {
			for (int i = from; i < t.size(); i++) {
				if (t.get(i).equals("(")) {
					i = close(t, i);
				} else if (words.contains(upper(t.get(i)))) {
					return i;
				}
			}
			return -1;
		}

		private static int close(List<String> t, int open) {
			int depth = 0;
			for (int i = open; i < t.size(); i++) {
				depth += t.get(i).equals("(") ? 1 : t.get(i).equals(")") ? -1 : 0;
				if (depth == 0) {
					return i;
				}
			}
			return t.size();
		}

		private static String upper(String s) {
			return s.toUpperCase(Locale.ROOT);
		}
	}
}
