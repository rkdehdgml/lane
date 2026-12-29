package lane;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A small strict JSON reader and writer for settings files. Values are Map, List, String, BigDecimal, Boolean and null. */
final class Json {
	/** Says what is wrong and in which line. */
	static final class Wrong extends Exception {
		private static final long serialVersionUID = 1L;

		Wrong(String message) {
			super(message);
		}
	}

	private static final int DEPTH = 20;

	private final String s;
	private int at;

	private Json(String s) {
		this.s = s;
	}

	static Object read(String text) throws Wrong {
		var j = new Json(text.startsWith("\uFEFF") ? text.substring(1) : text);
		Object v = j.value(0);
		j.space();
		if (j.at < j.s.length()) {
			throw j.wrong("끝난 뒤에 글자가 더 있습니다");
		}
		return v;
	}

	private Wrong wrong(String what) {
		int line = 1 + (int) s.substring(0, Math.min(at, s.length())).chars().filter(c -> c == '\n').count();
		return new Wrong(line + "번째 줄: " + what);
	}

	private void space() {
		while (at < s.length() && " \t\r\n".indexOf(s.charAt(at)) >= 0) {
			at++;
		}
	}

	private boolean take(char c) {
		space();
		if (at < s.length() && s.charAt(at) == c) {
			at++;
			return true;
		}
		return false;
	}

	private void need(char c) throws Wrong {
		if (!take(c)) {
			throw wrong("'" + c + "'가 있어야 합니다");
		}
	}

	private Object value(int depth) throws Wrong {
		if (depth > DEPTH) {
			throw wrong("너무 깊게 겹쳐 있습니다");
		}
		space();
		if (at >= s.length()) {
			throw wrong("내용이 중간에 끝났습니다");
		}
		char c = s.charAt(at);
		if (c == '{') {
			return object(depth);
		}
		if (c == '[') {
			at++;
			List<Object> all = new ArrayList<>();
			if (take(']')) {
				return all;
			}
			do {
				all.add(value(depth + 1));
			} while (take(','));
			need(']');
			return all;
		}
		if (c == '"') {
			return string();
		}
		for (Object[] w : new Object[][] { { "true", Boolean.TRUE }, { "false", Boolean.FALSE }, { "null", null } }) {
			if (s.startsWith((String) w[0], at)) {
				at += ((String) w[0]).length();
				return w[1];
			}
		}
		return number();
	}

	private Object object(int depth) throws Wrong {
		at++;
		Map<String, Object> all = new LinkedHashMap<>();
		if (take('}')) {
			return all;
		}
		do {
			space();
			if (at >= s.length() || s.charAt(at) != '"') {
				throw wrong("이름은 큰따옴표로 시작해야 합니다");
			}
			String k = string();
			need(':');
			if (all.containsKey(k)) {
				throw wrong("같은 이름이 두 번 나옵니다: " + k);
			}
			all.put(k, value(depth + 1));
		} while (take(','));
		need('}');
		return all;
	}

	private BigDecimal number() throws Wrong {
		int from = at;
		while (at < s.length() && "+-.eE0123456789".indexOf(s.charAt(at)) >= 0) {
			at++;
		}
		String n = s.substring(from, at);
		if (n.length() > 40 || !n.matches("-?(0|[1-9]\\d*)(\\.\\d+)?([eE][+-]?\\d{1,3})?")) {
			at = from;
			throw wrong("알 수 없는 값입니다");
		}
		return new BigDecimal(n);
	}

	private String string() throws Wrong {
		at++;
		var b = new StringBuilder();
		while (at < s.length()) {
			char c = s.charAt(at++);
			if (c == '"') {
				return b.toString();
			}
			if (c < ' ') {
				at--;
				throw wrong("따옴표를 닫지 않았습니다");
			}
			if (c != '\\') {
				b.append(c);
				continue;
			}
			char e = at < s.length() ? s.charAt(at++) : ' ';
			int plain = "\"\\/bfnrt".indexOf(e);
			if (plain >= 0) {
				b.append("\"\\/\b\f\n\r\t".charAt(plain));
			} else if (e == 'u' && at + 4 <= s.length() && s.substring(at, at + 4).matches("[0-9a-fA-F]{4}")) {
				b.append((char) Integer.parseInt(s.substring(at, at + 4), 16));
				at += 4;
			} else {
				throw wrong("\\ 뒤의 글자가 올바르지 않습니다");
			}
		}
		throw wrong("따옴표를 닫지 않았습니다");
	}

	static String write(Object v) {
		var b = new StringBuilder();
		write(b, v, "\n");
		return b.append('\n').toString();
	}

	private static void write(StringBuilder b, Object v, String line) {
		String in = line + "  ";
		if (v instanceof Map<?, ?> m) {
			b.append('{');
			String sep = in;
			for (var e : m.entrySet()) {
				b.append(sep);
				quote(b, String.valueOf(e.getKey()));
				b.append(": ");
				write(b, e.getValue(), in);
				sep = "," + in;
			}
			b.append(m.isEmpty() ? "" : line).append('}');
		} else if (v instanceof List<?> l) {
			b.append('[');
			String sep = in;
			for (Object o : l) {
				b.append(sep);
				write(b, o, in);
				sep = "," + in;
			}
			b.append(l.isEmpty() ? "" : line).append(']');
		} else if (v instanceof String t) {
			quote(b, t);
		} else {
			b.append(v);
		}
	}

	private static void quote(StringBuilder b, String t) {
		b.append('"');
		for (char c : t.toCharArray()) {
			if (c == '"' || c == '\\') {
				b.append('\\').append(c);
			} else if (c < ' ') {
				b.append(String.format("\\u%04x", (int) c));
			} else {
				b.append(c);
			}
		}
		b.append('"');
	}
}
