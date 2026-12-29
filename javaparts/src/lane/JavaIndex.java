package lane;

import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The main type of every Java file, read as text: names, inheritance, fields and return types. Enough to tell what a mapper or a page works with. */
final class JavaIndex {
	private static final Set<String> CONTAINERS = Set.of("List", "ArrayList", "Collection", "Set", "Iterable", "LinkedList");

	/** A declared type. {@code element} is the class inside a list or array; null when there is none or it is not named. */
	record Type(String name, String element) {
	}

	/** {@code attribute} and {@code request} are the names given by @ModelAttribute and @RequestParam, {@code mapper} the one given by @Param; null without the annotation. */
	record Param(Type type, String name, String attribute, String request, String mapper) {
	}

	static final class Unit {
		final Path file;
		final String text;
		/** Same length as the text; without comments. */
		final String plain;
		/** Same length as the text; without comments and string contents. */
		final String code;
		final String pkg;
		final String name;
		private String top;

		Unit(Path file, String text) {
			this.file = file;
			this.text = text;
			plain = Source.blank(text, false);
			code = Source.blank(text, true);
			Matcher p = Pattern.compile("\\bpackage\\s+([\\w.]+)\\s*;").matcher(code);
			pkg = p.find() ? p.group(1) : "";
			name = file.getFileName().toString().replaceAll("\\.java$", "");
		}

		String full() {
			return pkg.isEmpty() ? name : pkg + "." + name;
		}

		/** The members of the type without the insides of methods, brackets and nested types. */
		private String members() {
			if (top == null) {
				var b = new StringBuilder(code);
				int braces = 0;
				int round = 0;
				for (int i = 0; i < b.length(); i++) {
					char c = b.charAt(i);
					braces -= c == '}' ? 1 : 0;
					round -= c == ')' ? 1 : 0;
					if ((braces != 1 || round > 0) && c != '\n') {
						b.setCharAt(i, ' ');
					}
					braces += c == '{' ? 1 : 0;
					round += c == '(' ? 1 : 0;
				}
				top = b.toString();
			}
			return top;
		}

		boolean isInterface() {
			return Pattern.compile("\\binterface\\s+" + name + "\\b").matcher(code).find();
		}

		boolean declares(String field) {
			return Pattern.compile("[\\w>\\]]\\s+" + Pattern.quote(field) + "\\s*[;=,]").matcher(members()).find();
		}
	}

	private final Map<String, Unit> units = new HashMap<>();
	private final Map<String, List<Unit>> simple = new HashMap<>();

	void add(Unit u) {
		if (units.putIfAbsent(u.full(), u) == null) {
			simple.computeIfAbsent(u.name.toLowerCase(java.util.Locale.ROOT), k -> new ArrayList<>()).add(u);
		}
	}

	Collection<Unit> all() {
		return units.values();
	}

	Unit get(String full) {
		return units.get(full);
	}

	/** Classes with this simple name; MyBatis does not look at the case of an alias. */
	List<Unit> named(String name) {
		return simple.getOrDefault(name.toLowerCase(java.util.Locale.ROOT), List.of());
	}

	/** The full name of a type as {@code u} sees it; the name itself when it is not a class of the project. */
	String resolve(String type, Unit u) {
		String t = type.replaceAll("<.*", "").replaceAll("[\\s\\[\\]]", "");
		if (t.indexOf('.') >= 0) {
			return t;
		}
		Matcher one = Pattern.compile("\\bimport\\s+([\\w.]+\\." + Pattern.quote(t) + ")\\s*;").matcher(u.code);
		if (one.find()) {
			return one.group(1);
		}
		String near = u.pkg.isEmpty() ? t : u.pkg + "." + t;
		if (units.containsKey(near)) {
			return near;
		}
		Matcher many = Pattern.compile("\\bimport\\s+([\\w.]+)\\.\\*\\s*;").matcher(u.code);
		while (many.find()) {
			if (units.containsKey(many.group(1) + "." + t)) {
				return many.group(1) + "." + t;
			}
		}
		return t;
	}

	Type type(String declared, Unit u) {
		String d = declared.strip();
		if (d.endsWith("[]")) {
			return new Type("[]", resolve(d, u));
		}
		Matcher g = Pattern.compile("(?s)([\\w.]+)\\s*<\\s*(?:\\?\\s*extends\\s+)?([\\w.]+)\\s*(?:<.*>)?\\s*>").matcher(d);
		if (g.matches() && CONTAINERS.contains(g.group(1).substring(g.group(1).lastIndexOf('.') + 1))) {
			return new Type(g.group(1), resolve(g.group(2), u));
		}
		return new Type(resolve(d, u), null);
	}

	private String parent(Unit u) {
		Matcher m = Pattern.compile("\\bclass\\s+" + u.name + "\\b[^{]*?\\bextends\\s+([\\w.]+)").matcher(u.code);
		return m.find() ? resolve(m.group(1), u) : null;
	}

	/** The class and those below it that still have this same field, not one of their own with its name. */
	Set<String> family(String owner, String field) {
		Map<String, List<Unit>> below = new HashMap<>();
		for (Unit u : units.values()) {
			String p = parent(u);
			if (p != null) {
				below.computeIfAbsent(p, k -> new ArrayList<>()).add(u);
			}
		}
		Set<String> found = new LinkedHashSet<>(List.of(owner));
		Deque<String> open = new ArrayDeque<>(found);
		while (!open.isEmpty()) {
			for (Unit u : below.getOrDefault(open.pop(), List.of())) {
				if (!u.declares(field) && found.add(u.full())) {
					open.push(u.full());
				}
			}
		}
		return found;
	}

	/** Whether objects of the class can take a value under this name. */
	boolean has(String full, String property) {
		Set<String> seen = new HashSet<>();
		String setter = "set" + Character.toUpperCase(property.charAt(0)) + property.substring(1);
		for (Unit u = units.get(full); u != null && seen.add(u.full()); u = parent(u) == null ? null : units.get(parent(u))) {
			if (u.declares(property) || Pattern.compile("\\b" + Pattern.quote(setter) + "\\s*\\(").matcher(u.code).find()) {
				return true;
			}
		}
		return false;
	}

	/** What a method returns, by its name; null when it is not found or its overloads differ. */
	Type returns(Unit u, String method) {
		Matcher m = Pattern.compile("([A-Za-z_][\\w.]*(?:\\s*<[^;(){}]*>)?(?:\\s*\\[\\])?)\\s+" + Pattern.quote(method) + "\\s*\\(").matcher(u.members());
		Type found = null;
		while (m.find()) {
			Type t = type(m.group(1), u);
			if (found != null && !found.equals(t)) {
				return null;
			}
			found = t;
		}
		return found;
	}

	/** The parameters of the first method with this name at or after {@code from}; null when there is none. */
	List<Param> params(Unit u, String method, int from) {
		Matcher m = Pattern.compile("[\\w>\\]]\\s+" + Pattern.quote(method) + "\\s*\\(").matcher(u.code);
		if (!m.find(from)) {
			return null;
		}
		int end = Source.close(u.code, m.end() - 1) - 1;
		List<Param> found = new ArrayList<>();
		int depth = 0;
		int start = m.end();
		for (int i = m.end(); i <= end && i < u.code.length(); i++) {
			char c = u.code.charAt(i);
			if (i == end || c == ',' && depth == 0) {
				Param p = param(u.plain.substring(start, i), u);
				if (p != null) {
					found.add(p);
				}
				start = i + 1;
			}
			depth += c == '(' || c == '<' || c == '{' ? 1 : c == ')' || c == '>' || c == '}' ? -1 : 0;
		}
		return found;
	}

	private Param param(String source, Unit u) {
		String rest = source.strip();
		String attribute = null;
		String request = null;
		String mapper = null;
		while (rest.startsWith("@") || rest.startsWith("final ")) {
			Matcher a = Pattern.compile("^@([\\w.]+)\\s*").matcher(rest);
			if (!a.find()) {
				rest = rest.substring(6).strip();
				continue;
			}
			int end = a.end();
			String value = "";
			if (end < rest.length() && rest.charAt(end) == '(') {
				int close = Source.close(Source.blank(rest, true), end);
				Matcher v = Pattern.compile("^\\(\\s*(?:(?:.*?,\\s*)?(?:value|name)\\s*=\\s*)?\"([^\"]*)\"", Pattern.DOTALL).matcher(rest.substring(end, close));
				value = v.find() ? v.group(1) : "";
				end = close;
			}
			switch (a.group(1).substring(a.group(1).lastIndexOf('.') + 1)) {
			case "ModelAttribute" -> attribute = value;
			case "RequestParam" -> request = value;
			case "Param" -> mapper = value;
			default -> {
				// Validation and the like say nothing about names.
			}
			}
			rest = rest.substring(end).strip();
		}
		Matcher n = Pattern.compile("(?s)^(.+?)\\s+(\\w+)$").matcher(rest);
		if (!n.matches()) {
			return null;
		}
		return new Param(type(n.group(1).replace("...", "[]"), u), n.group(2), attribute, request != null && request.isEmpty() ? n.group(2) : request, mapper);
	}
}
