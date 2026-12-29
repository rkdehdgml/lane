package lane;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.Driver;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.ServiceLoader;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** One database connection, and the tools that read a whole project, spoken to with JSON messages over standard input and output. Ends when its input ends. */
public final class Db {
	private static final int CELL = 4000;
	private final OutputStream out;
	private final ExecutorService work = Executors.newSingleThreadExecutor(r -> {
		var t = new Thread(r, "sql");
		t.setDaemon(true);
		return t;
	});
	private final Tools tools = new Tools();
	private Connection con;
	private volatile Statement running;
	private volatile boolean ending;

	private Db(OutputStream out) {
		this.out = out;
	}

	public static void main(String[] args) throws IOException {
		var db = new Db(System.out);
		// Drivers like to print; that must not get between the messages.
		System.setOut(System.err);
		InputStream in = new BufferedInputStream(System.in);
		for (String m = read(in); m != null; m = read(in)) {
			db.take(m);
		}
		db.end();
		System.exit(0);
	}

	/** Nobody asks any more: stops what runs and closes the database, so that its files are complete. Lane waits for this, but not for ever. */
	private void end() {
		ending = true;
		var limit = new Thread(() -> {
			try {
				Thread.sleep(9000);
			} catch (InterruptedException e) {
				return;
			}
			Runtime.getRuntime().halt(1);
		});
		limit.setDaemon(true);
		limit.start();
		// No interrupt: some databases lose their files over it.
		work.shutdown();
		Statement s = running;
		try {
			if (s != null) {
				s.cancel();
			}
			work.awaitTermination(3, TimeUnit.SECONDS);
		} catch (SQLException | InterruptedException e) {
			// It is closed all the same.
		}
		close();
	}

	private static String read(InputStream in) throws IOException {
		int size = -1;
		while (true) {
			var line = new ByteArrayOutputStream();
			int c;
			while ((c = in.read()) != '\n') {
				if (c < 0) {
					return null;
				}
				line.write(c);
			}
			String l = line.toString(StandardCharsets.UTF_8).trim();
			if (l.isEmpty()) {
				if (size >= 0) {
					break;
				}
			} else if (l.toLowerCase().startsWith("content-length:")) {
				size = Integer.parseInt(l.substring(15).trim());
			}
		}
		byte[] b = in.readNBytes(size);
		return b.length < size ? null : new String(b, StandardCharsets.UTF_8);
	}

	private void write(Object id, String key, Object value) {
		var m = new LinkedHashMap<String, Object>();
		m.put("jsonrpc", "2.0");
		m.put("id", id);
		m.put(key, value);
		byte[] b = Json.write(m).getBytes(StandardCharsets.UTF_8);
		synchronized (out) {
			try {
				out.write(("Content-Length: " + b.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
				out.write(b);
				out.flush();
			} catch (IOException e) {
				// Lane is gone; the input ends too, and with it this program in good order.
			}
		}
	}

	@SuppressWarnings("unchecked")
	private void take(String text) {
		Map<String, Object> m;
		try {
			m = (Map<String, Object>) Json.read(text);
		} catch (Json.Wrong e) {
			return;
		}
		Object id = m.get("id");
		var p = m.get("params") instanceof Map<?, ?> q ? (Map<String, Object>) q : Map.<String, Object>of();
		String method = String.valueOf(m.get("method"));
		if (method.equals("cancel")) {
			// Beside the queue: what it stops is in the queue.
			Statement s = running;
			try {
				if (s != null) {
					s.cancel();
				}
				write(id, "result", s != null);
			} catch (SQLException e) {
				write(id, "error", Map.of("message", message(e)));
			}
			return;
		}
		work.execute(() -> {
			if (ending) {
				return;
			}
			try {
				write(id, "result", switch (method) {
				case "connect" -> connect(p);
				case "tables" -> tables(text(p, "text"));
				case "columns" -> columns(text(p, "schema"), text(p, "table"));
				case "ddl" -> TableText.of(open(), text(p, "schema"), text(p, "table"));
				case "explain" -> explain(text(p, "sql"), ((Number) p.get("max")).intValue());
				case "run" -> run(text(p, "sql"), ((Number) p.get("max")).intValue());
				default -> tools.has(method) ? tools.call(method, p, con) : unknown(method);
				});
			} catch (Throwable e) {
				write(id, "error", Map.of("message", message(e)));
			}
		});
	}

	private static Object unknown(String method) throws SQLException {
		throw new SQLException("모르는 요청입니다: " + method);
	}

	static String text(Map<String, Object> p, String key) {
		return p.get(key) instanceof String s ? s : "";
	}

	private static String message(Throwable e) {
		String m = e.getMessage() == null || e.getMessage().isBlank() ? e.getClass().getSimpleName() : e.getMessage().strip();
		if (e instanceof SQLException s && s.getSQLState() != null && !m.contains(s.getSQLState())) {
			m += " [" + s.getSQLState() + (s.getErrorCode() == 0 ? "" : ", " + s.getErrorCode()) + "]";
		}
		for (Throwable c = e.getCause(); c != null && c != c.getCause(); c = c.getCause()) {
			if (c.getMessage() != null && !m.contains(c.getMessage())) {
				m += "\n" + c.getMessage().strip();
			}
		}
		return m;
	}

	private Object connect(Map<String, Object> p) throws Exception {
		close();
		var jars = new ArrayList<URL>();
		for (Object j : p.get("jars") instanceof List<?> l ? l : List.of()) {
			Path at = Path.of(String.valueOf(j));
			if (!Files.isRegularFile(at)) {
				throw new SQLException("드라이버 파일이 없습니다: " + at);
			}
			jars.add(at.toUri().toURL());
		}
		var loader = new URLClassLoader(jars.toArray(URL[]::new), ClassLoader.getPlatformClassLoader());
		Thread.currentThread().setContextClassLoader(loader);
		String url = text(p, "url");
		String name = text(p, "driver");
		Driver driver = null;
		if (!name.isEmpty()) {
			try {
				driver = (Driver) loader.loadClass(name).getDeclaredConstructor().newInstance();
			} catch (ClassNotFoundException e) {
				throw new SQLException("드라이버 클래스가 그 jar 안에 없습니다: " + name);
			}
		} else {
			for (var found = ServiceLoader.load(Driver.class, loader).iterator(); driver == null && found.hasNext();) {
				Driver d = found.next();
				if (d.acceptsURL(url)) {
					driver = d;
				}
			}
		}
		if (driver == null || !driver.acceptsURL(url)) {
			throw new SQLException("이 주소에 맞는 드라이버를 찾지 못했습니다. 드라이버 jar와 주소를 확인하세요.");
		}
		var props = new Properties();
		if (!text(p, "user").isEmpty()) {
			props.setProperty("user", text(p, "user"));
			props.setProperty("password", text(p, "password"));
		}
		// A database that lives in this program writes its files completely only when it is shut down. One on a server is not ours to end.
		if (url.toLowerCase(Locale.ROOT).matches("jdbc:hsqldb:(?!hsqls?:|https?:).*") && !url.toLowerCase(Locale.ROOT).contains("shutdown=")) {
			props.setProperty("shutdown", "true");
		}
		con = driver.connect(url, props);
		if (con == null) {
			throw new SQLException("연결하지 못했습니다. 주소를 확인하세요.");
		}
		con.setAutoCommit(true);
		DatabaseMetaData d = con.getMetaData();
		return Map.of("product", d.getDatabaseProductName() + " " + d.getDatabaseProductVersion().lines().findFirst().orElse(""), "quote", d.getIdentifierQuoteString() == null ? "" : d.getIdentifierQuoteString().trim());
	}

	private Connection open() throws SQLException {
		if (con == null) {
			throw new SQLException("DB에 연결되어 있지 않습니다.");
		}
		return con;
	}

	private Object tables(String like) throws SQLException {
		var all = new ArrayList<Object>();
		String want = like.toLowerCase();
		try (ResultSet r = open().getMetaData().getTables(con.getCatalog(), null, "%", new String[] { "TABLE", "VIEW", "BASE TABLE" })) {
			while (r.next() && all.size() < 5000) {
				String schema = r.getString("TABLE_SCHEM");
				String name = r.getString("TABLE_NAME");
				String note = r.getString("REMARKS");
				if (schema != null && schema.matches("(?i)INFORMATION_SCHEMA|SYSTEM_LOBS|pg_catalog|SYS|SYSTEM|MDSYS|CTXSYS|XDB|WMSYS|ORDSYS|OLAPSYS|DBSNMP|SYSCAT|SYSGIS")) {
					continue;
				}
				if (want.isEmpty() || name.toLowerCase().contains(want) || note != null && note.toLowerCase().contains(want)) {
					var t = new LinkedHashMap<String, Object>();
					t.put("schema", schema == null ? "" : schema);
					t.put("name", name);
					t.put("view", "VIEW".equals(r.getString("TABLE_TYPE")));
					t.put("note", note == null ? "" : note);
					all.add(t);
				}
			}
		}
		return all;
	}

	private Object columns(String schema, String table) throws SQLException {
		DatabaseMetaData d = open().getMetaData();
		String sch = schema.isEmpty() ? null : schema;
		var keys = new ArrayList<String>();
		try (ResultSet r = d.getPrimaryKeys(con.getCatalog(), sch, table)) {
			while (r.next()) {
				keys.add(r.getString("COLUMN_NAME"));
			}
		} catch (SQLException e) {
			// A view has none, and some drivers say so with an error.
		}
		var all = new ArrayList<Object>();
		String mask = d.getSearchStringEscape() == null ? table : table.replace("_", d.getSearchStringEscape() + "_");
		try (ResultSet r = d.getColumns(con.getCatalog(), sch, mask, "%")) {
			while (r.next()) {
				var c = new LinkedHashMap<String, Object>();
				String note = r.getString("REMARKS");
				c.put("name", r.getString("COLUMN_NAME"));
				c.put("type", r.getString("TYPE_NAME"));
				c.put("jdbc", r.getInt("DATA_TYPE"));
				c.put("size", r.getInt("COLUMN_SIZE"));
				c.put("scale", r.getInt("DECIMAL_DIGITS"));
				c.put("must", r.getInt("NULLABLE") == DatabaseMetaData.columnNoNulls);
				c.put("key", keys.contains(r.getString("COLUMN_NAME")));
				c.put("note", note == null ? "" : note);
				all.add(c);
			}
		}
		return all;
	}

	/** The plan of one statement, which is not carried out. */
	private Object explain(String sql, int max) throws SQLException {
		String code = TableSource.blankStrings(TableSource.withoutComments(sql)).strip();
		if (code.indexOf(';') >= 0) {
			throw new SQLException("실행 계획은 한 문장씩 볼 수 있습니다. 문장 하나만 고르세요.");
		}
		// PostgreSQL would carry out what follows EXPLAIN ANALYZE, so only a statement itself may follow.
		if (!code.matches("(?is)(?:SELECT|WITH|INSERT|UPDATE|DELETE|MERGE)\\b.*")) {
			throw new SQLException("실행 계획은 SELECT, INSERT, UPDATE, DELETE, MERGE 문장만 볼 수 있습니다.");
		}
		String name = open().getMetaData().getDatabaseProductName();
		String n = name.toLowerCase(Locale.ROOT);
		if (n.contains("oracle")) {
			// The rows of the plan go to PLAN_TABLE, a temporary table of this session.
			String id = "LANE" + System.nanoTime() % 1_000_000_000L;
			run("EXPLAIN PLAN SET STATEMENT_ID = '" + id + "' FOR " + sql, 1);
			return run("SELECT PLAN_TABLE_OUTPUT FROM TABLE(DBMS_XPLAN.DISPLAY(NULL, '" + id + "', 'TYPICAL'))", max);
		}
		if (n.contains("hsql")) {
			return run("EXPLAIN PLAN FOR " + sql, max);
		}
		if (n.contains("mysql") || n.contains("maria") || n.contains("postgresql") || n.equals("h2")) {
			return run("EXPLAIN " + sql, max);
		}
		throw new SQLException(name + "에서는 SQL 한 문장으로 실행 계획을 받을 수 없어 Lane에서 보여 주지 못합니다. 그 DB의 전용 도구로 확인하세요.");
	}

	private Object run(String sql, int max) throws SQLException {
		long t = System.nanoTime();
		var m = new LinkedHashMap<String, Object>();
		try (Statement s = open().createStatement()) {
			running = s;
			s.setMaxRows(max + 1);
			s.setFetchSize(Math.min(max + 1, 500));
			boolean table = s.execute(sql);
			var columns = new ArrayList<Object>();
			var rows = new ArrayList<Object>();
			boolean more = false;
			if (table) {
				try (ResultSet r = s.getResultSet()) {
					ResultSetMetaData d = r.getMetaData();
					int n = d.getColumnCount();
					for (int i = 1; i <= n; i++) {
						columns.add(Map.of("name", d.getColumnLabel(i), "type", String.valueOf(d.getColumnTypeName(i)), "number", number(d.getColumnType(i))));
					}
					while (r.next()) {
						if (rows.size() == max) {
							more = true;
							break;
						}
						var row = new ArrayList<Object>();
						for (int i = 1; i <= n; i++) {
							row.add(cell(r, i, d.getColumnType(i)));
						}
						rows.add(row);
					}
				}
			}
			m.put("table", table);
			m.put("columns", columns);
			m.put("rows", rows);
			m.put("more", more);
			m.put("updated", table ? -1 : s.getUpdateCount());
		} finally {
			running = null;
		}
		m.put("ms", (System.nanoTime() - t) / 1_000_000);
		return m;
	}

	private static boolean number(int type) {
		return switch (type) {
		case Types.TINYINT, Types.SMALLINT, Types.INTEGER, Types.BIGINT, Types.DECIMAL, Types.NUMERIC, Types.REAL, Types.FLOAT, Types.DOUBLE -> true;
		default -> false;
		};
	}

	private static String cell(ResultSet r, int i, int type) throws SQLException {
		if (type == Types.BLOB || type == Types.BINARY || type == Types.VARBINARY || type == Types.LONGVARBINARY) {
			byte[] b = r.getBytes(i);
			return b == null ? null : "(이진 데이터 " + b.length + "바이트)";
		}
		String s = r.getString(i);
		return s == null || s.length() <= CELL ? s : s.substring(0, CELL) + "…";
	}

	private void close() {
		try {
			if (con != null) {
				con.close();
			}
		} catch (SQLException e) {
			// It is going away anyway.
		}
		con = null;
	}
}
