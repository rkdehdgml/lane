package lane;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Finds tags and their attributes with their positions, in mapper XML and in JSP pages where tags may stand inside attribute values. */
final class Markup {
	record Attr(String value, int offset) {
	}

	/** {@code end} is just after the closing bracket. */
	record Tag(String name, boolean closing, boolean empty, int start, int end, Map<String, Attr> attributes) {
		String get(String attribute) {
			Attr a = attributes.get(attribute);
			return a == null ? "" : a.value;
		}
	}

	private static final Pattern OPEN = Pattern.compile("<(/?)([A-Za-z][\\w:.-]*)");

	private Markup() {
	}

	/** Blanks what the pattern matches but keeps every position and line. */
	static String blank(String text, String pattern) {
		return Pattern.compile(pattern, Pattern.DOTALL).matcher(text).replaceAll(m -> Matcher.quoteReplacement(m.group().replaceAll("[^\\n\\r]", " ")));
	}

	/** Tags of an XML text whose comments are blanked. Text in CDATA sections is not taken for tags. */
	static List<Tag> xml(String text) {
		String t = blank(text, "<!\\[CDATA\\[.*?\\]\\]>");
		List<Tag> found = new ArrayList<>();
		Matcher m = OPEN.matcher(t);
		int at = 0;
		while (m.find(at)) {
			Map<String, Attr> a = new HashMap<>();
			int i = m.end();
			while (i < t.length() && t.charAt(i) != '>') {
				char c = t.charAt(i);
				if (c == '"' || c == '\'') {
					int close = t.indexOf(c, i + 1);
					if (close < 0) {
						return found;
					}
					int n = i;
					while (n > m.end() && (Character.isWhitespace(t.charAt(n - 1)) || t.charAt(n - 1) == '=')) {
						n--;
					}
					int from = n;
					while (from > m.end() && !Character.isWhitespace(t.charAt(from - 1)) && t.charAt(from - 1) != '"' && t.charAt(from - 1) != '\'') {
						from--;
					}
					a.putIfAbsent(t.substring(from, n), new Attr(t.substring(i + 1, close), i + 1));
					i = close;
				}
				i++;
			}
			if (i >= t.length()) {
				break;
			}
			found.add(new Tag(m.group(2), !m.group(1).isEmpty(), t.charAt(i - 1) == '/', m.start(), i + 1, a));
			at = i + 1;
		}
		return found;
	}

	/**
	 * Tags of a JSP whose comments are blanked, also those inside attribute values of others. Only attributes with a plain value of name characters are given:
	 * they are all that a rename needs.
	 */
	static List<Tag> jsp(String text) {
		// Expressions may hold brackets, and script code holds comparisons.
		String t = blank(blank(text, "[$#]\\{[^}]*\\}"), "<%.*?%>");
		List<Tag> found = new ArrayList<>();
		Matcher m = OPEN.matcher(t);
		while (m.find()) {
			int depth = 1;
			int i = m.end();
			var own = new StringBuilder(t.substring(m.start(), i));
			for (; i < t.length() && depth > 0; i++) {
				char c = t.charAt(i);
				depth += c == '<' ? 1 : 0;
				own.append(depth == 1 ? c : ' ');
				depth -= c == '>' ? 1 : 0;
			}
			if (depth > 0) {
				continue;
			}
			Map<String, Attr> a = new HashMap<>();
			Matcher x = Pattern.compile("(?<=\\s)([\\w:-]+)\\s*=\\s*([\"'])([\\w.\\[\\]-]*)\\2").matcher(own);
			while (x.find()) {
				a.putIfAbsent(x.group(1), new Attr(x.group(3), m.start() + x.start(3)));
			}
			found.add(new Tag(m.group(2), !m.group(1).isEmpty(), t.charAt(i - 2) == '/', m.start(), i, a));
		}
		return found;
	}
}
