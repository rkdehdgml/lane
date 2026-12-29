package lane;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import lane.CrudWriter.Field;
import lane.CrudWriter.Input;
import lane.CrudWriter.Style;
import lane.TableSource.Dialect;
import lane.TableSource.Table;

/** Link check, names in mappers and pages, and code for a table: reads a project and answers. Writes nothing. */
final class Tools {
	private static final Set<String> ALL = Set.of("check", "rename", "crudTables", "crudPlan", "crudMake");
	private Table table;
	private CrudProject project;

	boolean has(String method) {
		return ALL.contains(method);
	}

	Object call(String method, Map<String, Object> p, Connection con) throws Exception {
		Path root = Path.of(Db.text(p, "root"));
		return switch (method) {
		case "check" -> check(root, p);
		case "rename" -> rename(root, p);
		case "crudTables" -> crudTables(root);
		case "crudPlan" -> crudPlan(root, p, con);
		default -> crudMake(root, p);
		};
	}

	/** Lines from 1, columns from 0, as the editor counts them. */
	private static final class Places {
		private final Map<Path, String> texts = new HashMap<>();

		Map<String, Object> at(Path file, int offset) throws IOException {
			String t = texts.get(file);
			if (t == null) {
				t = Source.read(file);
				texts.put(file, t);
			}
			return at(file, t, offset);
		}

		static Map<String, Object> at(Path file, String t, int offset) {
			int i = Math.max(0, Math.min(offset, t.length()));
			int start = t.lastIndexOf('\n', i - 1) + 1;
			int line = 1 + (int) t.substring(0, start).chars().filter(c -> c == '\n').count();
			return map("path", file.toString(), "line", line, "col", i - start - (start == 0 && t.startsWith("\uFEFF") && i > 0 ? 1 : 0));
		}
	}

	private static Map<String, Object> map(Object... all) {
		var m = new LinkedHashMap<String, Object>();
		for (int i = 0; i < all.length; i += 2) {
			m.put((String) all[i], all[i + 1]);
		}
		return m;
	}

	// ---- Link check

	private static Object check(Path root, Map<String, Object> p) throws IOException {
		var finder = new RouteFinder(root);
		Path file = Path.of(Db.text(p, "file"));
		String text = Source.read(file);
		int caret = offset(text, ((Number) p.get("line")).intValue());
		var route = (text.contains("Controller") && file.toString().endsWith(".java") ? finder.find(file, text, caret) : finder.through(file, caret)).orElse(null);
		if (route == null) {
			return map("title", "", "message", "커서가 있는 곳과 이어진 요청을 찾지 못했습니다.", "rows", List.of());
		}
		var r = LinkCheck.check(route, new ProjectFacts(root));
		var places = new Places();
		var rows = new ArrayList<Object>();
		for (var x : r.rows()) {
			rows.add(map("state", x.state().name(), "name", x.name(), "result", x.result(), "column", x.column(), "note", x.note(), "jsp", x.jsp() == null ? null : places.at(x.jsp().file(), x.jsp().offset()), "mapper",
					x.mapper() == null ? null : places.at(x.mapper().file(), x.mapper().offset())));
		}
		return map("title", r.title(), "message", r.message(), "rows", rows);
	}

	/** The end of a line, so that a method that starts in it counts. */
	private static int offset(String text, int line) {
		int at = 0;
		for (int n = 1; n < line; n++) {
			int next = text.indexOf('\n', at);
			if (next < 0) {
				break;
			}
			at = next + 1;
		}
		int end = text.indexOf('\n', at);
		return end < 0 ? text.length() : end;
	}

	// ---- Names in mappers and pages

	private static Object rename(Path root, Map<String, Object> p) throws IOException {
		var open = new HashMap<Path, String>();
		if (p.get("open") instanceof Map<?, ?> m) {
			m.forEach((k, v) -> open.put(Path.of((String) k), (String) v));
		}
		var names = new RenameEdits(List.of(root), open, () -> false);
		String owner = Db.text(p, "owner");
		String old = Db.text(p, "old");
		String now = Db.text(p, "now");
		var plan = switch (Db.text(p, "kind")) {
		case "property" -> names.property(owner, old, old, now);
		case "method" -> names.method(owner, old, now);
		case "type" -> names.type(owner, owner.substring(0, owner.length() - old.length()) + now);
		default -> names.pack(old, now);
		};
		var edits = new ArrayList<Object>();
		for (var e : plan.edits()) {
			String t = names.text(e.file());
			edits.add(map("from", Places.at(e.file(), t, e.offset()), "to", Places.at(e.file(), t, e.offset() + e.length()), "text", e.text(), "what", e.what()));
		}
		var doubts = new ArrayList<Object>();
		for (var d : plan.doubts()) {
			doubts.add(map("at", Places.at(d.file(), names.text(d.file()), d.offset()), "why", d.why()));
		}
		return map("edits", edits, "doubts", doubts);
	}

	// ---- Code for a table

	private Object crudTables(Path root) throws IOException {
		project = new CrudProject(root);
		return project.tables.stream().map(t -> map("name", t.name(), "note", t.comment(), "origin", t.origin())).toList();
	}

	private Object crudPlan(Path root, Map<String, Object> p, Connection con) throws Exception {
		if (project == null || !project.root.equals(root)) {
			project = new CrudProject(root);
		}
		String name = Db.text(p, "table");
		String origin = Db.text(p, "origin");
		var found = origin.isEmpty() && con != null ? TableSource.read(con, "DB", Db.text(p, "schema"), name) : project.tables.stream().filter(t -> t.name().equals(name) && t.origin().equals(origin)).toList();
		if (found.isEmpty()) {
			throw new IOException("테이블을 찾지 못했습니다: " + name);
		}
		table = found.get(0);
		String entity = CrudWriter.entityName(table.simpleName());
		var style = project.egov.isEmpty() ? project.jpa ? Style.JPA : Style.MYBATIS : Style.EGOV;
		var styles = new ArrayList<Object>();
		for (Style s : Style.values()) {
			styles.add(map("id", s.name(), "label", s.label, "why", s == Style.EGOV && project.egov.isEmpty() ? "이 프로젝트에 전자정부프레임워크 라이브러리가 없습니다." : ""));
		}
		var inputs = new ArrayList<Object>();
		for (Input i : Input.values()) {
			inputs.add(map("id", i.name(), "label", i.label));
		}
		var fields = new ArrayList<Object>();
		for (Field f : CrudWriter.fields(table)) {
			var c = f.column();
			fields.add(map("column", c.name(), "type", c.type() + (c.length() > 0 && c.type().contains("CHAR") ? "(" + c.length() + ")" : ""), "key", c.key(), "java", f.java(), "label", f.label(), "input", f.input().name(), "required", f.required()));
		}
		return map("table", table.name(), "note", table.comment(), "pack", project.basePackage + "." + entity.toLowerCase(Locale.ROOT), "entity", entity, "style", style.name(), "styles", styles, "inputs", inputs, "fields", fields, "encoding",
				encoding(root.resolve(project.javaDir)));
	}

	private Object crudMake(Path root, Map<String, Object> p) throws IOException {
		if (table == null) {
			throw new IOException("먼저 테이블을 고르세요.");
		}
		var plain = CrudWriter.fields(table);
		var fields = new ArrayList<Field>();
		var given = (List<?>) p.get("fields");
		for (int i = 0; i < plain.size(); i++) {
			var g = (Map<?, ?>) given.get(i);
			fields.add(new Field(plain.get(i).column(), ((String) g.get("java")).strip(), ((String) g.get("label")).strip(), Input.valueOf((String) g.get("input")), Boolean.TRUE.equals(g.get("required"))));
		}
		var dialect = project.dialect != null ? project.dialect : table.dialect() != null ? table.dialect() : Dialect.MYSQL;
		var plan = new CrudWriter.Plan(table, dialect, Style.valueOf(Db.text(p, "style")), Db.text(p, "pack").strip(), Db.text(p, "entity").strip(), List.copyOf(fields), Boolean.TRUE.equals(p.get("paging")),
				Boolean.TRUE.equals(p.get("search")) && !CrudWriter.searched(fields).isEmpty());
		var problems = CrudWriter.problems(plan);
		if (!problems.isEmpty()) {
			return map("problems", problems, "notes", List.of(), "files", List.of());
		}
		var made = CrudWriter.write(plan, project);
		return map("problems", List.of(), "notes", CrudWriter.notes(plan, project, made), "files", made.stream().map(m -> map("path", m.path(), "note", m.note(), "text", m.text(), "exists", Files.exists(root.resolve(m.path())))).toList());
	}

	/** MS949 when the project's Java sources are written so. */
	private static String encoding(Path java) throws IOException {
		var ms949 = new boolean[1];
		var seen = new int[1];
		if (Files.isDirectory(java)) {
			Files.walkFileTree(java, new SimpleFileVisitor<>() {
				@Override
				public FileVisitResult visitFile(Path f, BasicFileAttributes a) throws IOException {
					if (!f.toString().endsWith(".java") || a.size() > 500_000) {
						return FileVisitResult.CONTINUE;
					}
					try {
						StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(Files.readAllBytes(f)));
					} catch (CharacterCodingException e) {
						ms949[0] = true;
						return FileVisitResult.TERMINATE;
					}
					return ++seen[0] > 500 ? FileVisitResult.TERMINATE : FileVisitResult.CONTINUE;
				}
			});
		}
		return ms949[0] ? "EUC-KR" : "UTF-8";
	}
}
