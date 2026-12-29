package lane;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Tables with their columns, read from CREATE TABLE statements in SQL files or from an open database connection. */
final class TableSource {
	/** The databases whose paging and date syntax the generated SQL can follow. */
	enum Dialect {
		MYSQL("MySQL, MariaDB"), ORACLE("Oracle"), TIBERO("Tibero"), ALTIBASE("Altibase"), CUBRID("CUBRID"), POSTGRESQL("PostgreSQL"), HSQL("HSQLDB, H2");

		final String label;

		Dialect(String label) {
			this.label = label;
		}

		boolean rownum() {
			return this == ORACLE || this == TIBERO || this == ALTIBASE;
		}

		/** Null when the name says nothing about the database. */
		static Dialect named(String text) {
			String t = text.toLowerCase(Locale.ROOT);
			return t.contains("mysql") || t.contains("maria") ? MYSQL
					: t.contains("oracle") ? ORACLE
							: t.contains("tibero") ? TIBERO
									: t.contains("altibase") ? ALTIBASE : t.contains("cubrid") ? CUBRID : t.contains("postgre") ? POSTGRESQL : t.contains("hsql") || t.matches("(?s).*\\bh2\\b.*") ? HSQL : null;
		}
	}

	/**
	 * {@code type} is upper case and has no length. {@code generated} says that the database numbers the column itself or computes it; {@code sequence} names the
	 * sequence that does. {@code values} are the choices of an ENUM.
	 */
	record Column(String name, String type, int length, int scale, boolean required, boolean key, boolean generated, String sequence, boolean hasDefault, String comment, List<String> values) {
		private Column with(boolean isKey, String seq, String text) {
			return new Column(name, type, length, scale, required || isKey, isKey, generated, seq, hasDefault, text, values);
		}
	}

	/** {@code name} may carry a schema. {@code origin} is the SQL file or connection to show to the user. */
	record Table(String name, String comment, List<Column> columns, String origin, Dialect dialect) {
		String simpleName() {
			return name.substring(name.lastIndexOf('.') + 1);
		}

		List<Column> keys() {
			return columns.stream().filter(Column::key).toList();
		}
	}

	private static final int MAX_TABLES = 1000;
	private static final String NAME = "(?:[\"`]?[\\p{L}_][\\p{L}\\p{N}_$#]*[\"`]?\\.)?[\"`]?[\\p{L}_][\\p{L}\\p{N}_$#]*[\"`]?";
	private static final Pattern CREATE = Pattern.compile("\\bCREATE\\s+(?:\\w+\\s+){0,3}?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(" + NAME + ")\\s*\\(", Pattern.CASE_INSENSITIVE);
	private static final Pattern SEQUENCE = Pattern.compile("\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:SEQUENCE|SERIAL)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(" + NAME + ")", Pattern.CASE_INSENSITIVE);
	private static final Pattern ADD_KEY = Pattern.compile("\\bALTER\\s+TABLE\\s+(?:ONLY\\s+)?(" + NAME + ")\\s+ADD\\s*\\(?\\s*(?:CONSTRAINT\\s+\\S+\\s+)?PRIMARY\\s+KEY\\s*\\(([^)]*)\\)", Pattern.CASE_INSENSITIVE);
	private static final Pattern COMMENT_ON = Pattern.compile("\\bCOMMENT\\s+ON\\s+(TABLE|COLUMN)\\s+([\\p{L}\\p{N}_$#.\"`]+)\\s+IS\\s+'", Pattern.CASE_INSENSITIVE);
	private static final Pattern NOT_COLUMN = Pattern.compile("(?i)(?:CONSTRAINT|PRIMARY\\s+KEY|UNIQUE|KEY|INDEX|FOREIGN\\s+KEY|CHECK|FULLTEXT|SPATIAL|EXCLUDE|LIKE)\\b.*", Pattern.DOTALL);
	private static final Pattern KEY = Pattern.compile("(?i)\\bPRIMARY\\s+KEY\\b[^(]*\\(([^)]*)\\)");
	private static final Pattern COLUMN = Pattern.compile("([\"`]?)([\\p{L}_][\\p{L}\\p{N}_$#]*)\\1\\s+([A-Za-z]\\w*(?:\\s+(?:PRECISION|VARYING|UNSIGNED)\\b)?)\\s*(\\()?", Pattern.CASE_INSENSITIVE);

	private TableSource() {
	}

	/** One name for the same type. A DATE of Oracle and its relatives also holds the time, so it is called DATETIME here. */
	private static String type(String name, Dialect dialect) {
		return name.equals("DATE") && dialect != null && dialect.rownum() ? "DATETIME" : name.equals("CHARACTER") || name.equals("BPCHAR") || name.equals("NCHAR") ? "CHAR" : name;
	}

	/** Every table a SQL text creates, in its order. {@code origin} is also searched for the name of the database. */
	static List<Table> parse(String sql, String origin) {
		String text = withoutComments(sql);
		// Same length, with the contents of strings blanked, to find structure without being misled by comments in quotes.
		String code = blankStrings(text);
		Dialect dialect = dialect(origin, code);
		Map<String, String> comments = new HashMap<>();
		Matcher c = COMMENT_ON.matcher(code);
		while (c.find()) {
			String[] name = plain(c.group(2)).toUpperCase(Locale.ROOT).split("\\.");
			int parts = c.group(1).equalsIgnoreCase("TABLE") ? 1 : 2;
			if (name.length >= parts) {
				comments.put(String.join(".", List.of(name).subList(name.length - parts, name.length)), string(text, c.end() - 1));
			}
		}
		Map<String, Set<String>> keys = new HashMap<>();
		Matcher a = ADD_KEY.matcher(code);
		while (a.find()) {
			keys.put(simple(a.group(1)), names(a.group(2)));
		}
		List<String> sequences = new ArrayList<>();
		Matcher s = SEQUENCE.matcher(code);
		while (s.find()) {
			sequences.add(plain(s.group(1)));
		}
		List<Table> found = new ArrayList<>();
		Matcher m = CREATE.matcher(code);
		while (m.find()) {
			int end = Source.close(code, m.end() - 1);
			String table = simple(m.group(1));
			List<Column> columns = new ArrayList<>();
			Set<String> key = new HashSet<>(keys.getOrDefault(table, Set.of()));
			int depth = 0;
			int from = m.end();
			for (int i = from; i < end; i++) {
				char ch = code.charAt(i);
				if (depth == 0 && (ch == ',' || i == end - 1)) {
					define(code.substring(from, i), text.substring(from, i), columns, key, dialect);
					from = i + 1;
				}
				depth += ch == '(' ? 1 : ch == ')' ? -1 : 0;
			}
			if (columns.isEmpty()) {
				continue;
			}
			int stop = code.indexOf(';', end);
			Matcher own = Pattern.compile("(?i)\\bCOMMENT\\s*=?\\s*'").matcher(code).region(end, Math.min(stop < 0 ? code.length() : stop, end + 400));
			String comment = own.find() ? string(text, own.end() - 1) : comments.getOrDefault(table, "");
			columns.replaceAll(x -> {
				String n = x.name.toUpperCase(Locale.ROOT);
				boolean isKey = key.contains(n);
				return x.with(isKey, isKey && key.size() == 1 && !x.generated ? sequence(sequences, table, n) : "", x.comment.isEmpty() ? comments.getOrDefault(table + "." + n, "") : x.comment);
			});
			found.add(new Table(plain(m.group(1)), comment, List.copyOf(columns), origin, dialect));
		}
		return found;
	}

	/** Reads one part between commas. */
	private static void define(String code, String text, List<Column> columns, Set<String> key, Dialect dialect) {
		int lead = code.length() - code.stripLeading().length();
		String def = code.strip();
		if (NOT_COLUMN.matcher(def).matches() && !def.matches("(?is)(?:KEY|INDEX|LIKE)\\s+(?:VAR)?(?:CHAR|N?VARCHAR2?|INT|INTEGER|BIGINT|NUMBER|TEXT)\\b.*")) {
			Matcher k = KEY.matcher(def);
			if (k.find()) {
				key.addAll(names(k.group(1)));
			}
			return;
		}
		Matcher m = COLUMN.matcher(def);
		if (!m.lookingAt()) {
			return;
		}
		String type = m.group(3).toUpperCase(Locale.ROOT).replaceAll("\\s+", " ");
		int length = 0;
		int scale = 0;
		int after = m.end();
		List<String> values = List.of();
		if (m.group(4) != null) {
			after = Source.close(def, m.end() - 1);
			String args = def.substring(m.end(), Math.max(m.end(), after - 1));
			Matcher n = Pattern.compile("^\\s*(\\d{1,9})\\D*?(?:,\\s*(-?\\d{1,4}))?\\s*$").matcher(args);
			if (n.find()) {
				length = Integer.parseInt(n.group(1));
				scale = n.group(2) == null ? 0 : Integer.parseInt(n.group(2));
			} else if (type.equals("ENUM")) {
				values = new ArrayList<>();
				Matcher q = Pattern.compile("'[^']*'").matcher(args);
				while (q.find()) {
					values.add(string(text, lead + m.end() + q.start()));
				}
			}
		}
		String rest = def.substring(after);
		String upper = rest.toUpperCase(Locale.ROOT);
		if (upper.matches("(?s)\\s*UNSIGNED\\b.*")) {
			type += " UNSIGNED";
		} else if (upper.matches("(?s)\\s*WITH\\s+(?:LOCAL\\s+)?TIME\\s+ZONE\\b.*")) {
			type += " WITH TIME ZONE";
		}
		if (upper.matches("(?s).*\\bPRIMARY\\s+KEY\\b.*")) {
			key.add(m.group(2).toUpperCase(Locale.ROOT));
		}
		type = type(type, dialect);
		Matcher note = Pattern.compile("(?i)\\bCOMMENT\\s+'").matcher(rest);
		columns.add(new Column(m.group(2), type, length, scale, upper.matches("(?s).*\\bNOT\\s+NULL\\b.*"), false,
				type.endsWith("SERIAL") || upper.matches("(?s).*\\b(?:AUTO_INCREMENT|IDENTITY|GENERATED\\s+ALWAYS\\s+AS|NEXTVAL)\\b.*"), "",
				upper.matches("(?s).*\\bDEFAULT\\b(?!\\s+NULL\\b).*"), note.find() ? string(text, lead + after + note.end() - 1) : "", values));
	}

	private static String sequence(List<String> all, String table, String key) {
		String t = table.replaceFirst("^(?:TB|T|TBL)_", "");
		for (String s : all) {
			String core = simple(s).replaceFirst("^(?:SEQ|SQ)_|_(?:SEQ|SQ)$", "");
			if (!core.equals(simple(s)) && (core.equals(table) || core.equals(t) || core.equals(table + "_" + key) || core.equals(t + "_" + key) || core.equals(table + "_ID") || core.equals(key))) {
				return s;
			}
		}
		return "";
	}

	private static Dialect dialect(String origin, String code) {
		Dialect d = Dialect.named(origin);
		if (d != null) {
			return d;
		}
		String t = code.toUpperCase(Locale.ROOT);
		return t.contains("AUTO_INCREMENT") && !t.contains("STRING") || t.matches("(?s).*\\bENGINE\\s*=.*") || t.contains("`") ? Dialect.MYSQL
				: t.contains("VARCHAR2") || t.matches("(?s).*\\bNUMBER\\s*\\(.*") ? Dialect.ORACLE
						: t.matches("(?s).*\\b(?:BIGSERIAL|SERIAL|BYTEA|TIMESTAMPTZ)\\b.*") ? Dialect.POSTGRESQL : t.matches("(?s).*\\bCREATE\\s+(?:MEMORY|CACHED)\\s+TABLE\\b.*") ? Dialect.HSQL : null;
	}

	private static Set<String> names(String list) {
		Set<String> all = new HashSet<>();
		for (String n : list.split(",")) {
			String name = plain(n.strip().split("[\\s(]")[0]);
			if (!name.isEmpty()) {
				all.add(name.toUpperCase(Locale.ROOT));
			}
		}
		return all;
	}

	private static String plain(String name) {
		return name.replaceAll("[\"`]", "");
	}

	private static String simple(String name) {
		String n = plain(name);
		return n.substring(n.lastIndexOf('.') + 1).toUpperCase(Locale.ROOT);
	}

	/** The SQL string whose opening quote is at {@code open}. */
	private static String string(String text, int open) {
		var b = new StringBuilder();
		for (int i = open + 1; i < text.length(); i++) {
			if (text.charAt(i) == '\'') {
				if (i + 1 >= text.length() || text.charAt(i + 1) != '\'') {
					break;
				}
				i++;
			}
			b.append(text.charAt(i));
		}
		return b.toString().strip();
	}

	static String withoutComments(String sql) {
		return Pattern.compile("'(?:[^']|'')*+'|--[^\\n]*|/\\*.*?\\*/", Pattern.DOTALL).matcher(sql).replaceAll(m -> Matcher.quoteReplacement(m.group().startsWith("'") ? m.group() : m.group().replaceAll("[^\\n]", " ")));
	}

	static String blankStrings(String sql) {
		return Pattern.compile("'(?:[^']|'')*+'").matcher(sql).replaceAll(m -> "'" + " ".repeat(m.group().length() - 2) + "'");
	}

	/** Reads the tables of an open connection. It only asks for the catalogue and never touches rows, settings or passwords. */
	static List<Table> read(Connection open, String origin) throws SQLException {
		return read(open, origin, null, null);
	}

	/** All tables, or only one of them. */
	static List<Table> read(Connection open, String origin, String wantedSchema, String only) throws SQLException {
		DatabaseMetaData meta = open.getMetaData();
		Dialect dialect = Dialect.named(meta.getDatabaseProductName() + " " + meta.getURL());
		String catalog = open.getCatalog();
		String schema = wantedSchema != null && !wantedSchema.isEmpty() ? wantedSchema : open.getSchema();
		List<String[]> names = new ArrayList<>();
		try (ResultSet r = meta.getTables(catalog, schema, "%", new String[] { "TABLE", "BASE TABLE" })) {
			while (r.next() && names.size() < MAX_TABLES) {
				if (only != null && !only.equals(r.getString("TABLE_NAME"))) {
					continue;
				}
				names.add(new String[] { r.getString("TABLE_NAME"), text(r.getString("REMARKS")) });
			}
		}
		String escape = meta.getSearchStringEscape();
		List<Table> found = new ArrayList<>();
		for (String[] n : names) {
			Set<String> key = new HashSet<>();
			try (ResultSet r = meta.getPrimaryKeys(catalog, schema, n[0])) {
				while (r.next()) {
					key.add(r.getString("COLUMN_NAME"));
				}
			}
			List<Column> columns = new ArrayList<>();
			String exact = escape == null || escape.isEmpty() ? n[0] : n[0].replace(escape, escape + escape).replace("_", escape + "_").replace("%", escape + "%");
			try (ResultSet r = meta.getColumns(catalog, schema, exact, "%")) {
				while (r.next()) {
					// Fields are read in the order of the JDBC description, because some drivers allow nothing else.
					if (!n[0].equals(r.getString("TABLE_NAME"))) {
						continue;
					}
					String name = r.getString("COLUMN_NAME");
					String type = type(text(r.getString("TYPE_NAME")).toUpperCase(Locale.ROOT).replaceAll("\\s*\\(.*?\\)", ""), dialect);
					int size = r.getInt("COLUMN_SIZE");
					int scale = r.getInt("DECIMAL_DIGITS");
					boolean required = r.getInt("NULLABLE") == DatabaseMetaData.columnNoNulls;
					String comment = text(r.getString("REMARKS"));
					String def = r.getString("COLUMN_DEF");
					columns.add(new Column(name, type, size, scale, required, key.contains(name), automatic(r) || def != null && def.toLowerCase(Locale.ROOT).contains("nextval"), "",
							def != null && !def.strip().equalsIgnoreCase("NULL"), comment, List.of()));
				}
			}
			if (!columns.isEmpty()) {
				found.add(new Table(n[0], n[1], List.copyOf(columns), origin, dialect));
			}
		}
		return found;
	}

	private static boolean automatic(ResultSet r) {
		try {
			return "YES".equalsIgnoreCase(r.getString("IS_AUTOINCREMENT"));
		} catch (SQLException e) {
			// Old drivers do not know this field; the user can still choose how the column gets its value.
			return false;
		}
	}

	private static String text(String s) {
		return s == null ? "" : s.strip();
	}

	static List<Table> read(Path file, Path root) throws IOException {
		return Files.isRegularFile(file) ? parse(Source.read(file), root.relativize(file).toString().replace('\\', '/')) : List.of();
	}
}
