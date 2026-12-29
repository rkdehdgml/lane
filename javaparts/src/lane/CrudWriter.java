package lane;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import lane.TableSource.Column;
import lane.TableSource.Dialect;
import lane.TableSource.Table;

/** Makes the source of a list and an input screen, or a REST address, for one table. It only returns text: nothing is read or written here. */
final class CrudWriter {
	enum Style {
		MYBATIS("Spring, MyBatis, JSP"), JPA("Spring, JPA, REST"), EGOV("전자정부프레임워크");

		final String label;

		Style(String label) {
			this.label = label;
		}
	}

	enum Input {
		AUTO("자동 생성"), TEXT("텍스트"), AREA("여러 줄 텍스트"), SELECT("선택 목록"), NONE("사용 안 함");

		final String label;

		Input(String label) {
			this.label = label;
		}
	}

	/** One column as the user wants it. {@code label} is the name on the screen. */
	record Field(Column column, String java, String label, Input input, boolean required) {
		String type() {
			return javaType(column);
		}

		boolean shown() {
			return input != Input.NONE;
		}

		boolean typed() {
			return input != Input.NONE && input != Input.AUTO;
		}
	}

	record Plan(Table table, Dialect dialect, Style style, String pack, String entity, List<Field> fields, boolean paging, boolean search) {
		List<Field> keys() {
			return fields.stream().filter(f -> f.column.key()).toList();
		}

		List<Field> shown() {
			return fields.stream().filter(Field::shown).toList();
		}
	}

	/** A file to write: its path in the project, what it holds in a few words, and its text. */
	record Made(String path, String note, String text) {
		String name() {
			return path.substring(path.lastIndexOf('/') + 1);
		}
	}

	private static final Set<String> KEYWORDS = Set.of("abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do", "double", "else", "enum", "extends", "final", "finally",
			"float", "for", "goto", "if", "implements", "import", "instanceof", "int", "interface", "long", "native", "new", "package", "private", "protected", "public", "return", "short", "static", "strictfp", "super", "switch",
			"synchronized", "this", "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false", "null", "record", "var", "yield", "sealed", "permits",
			// Words of the JSP expression language, which cannot be property names there.
			"and", "or", "not", "eq", "ne", "lt", "gt", "le", "ge", "empty", "div", "mod");
	/** Class names the generated code uses itself, and variables that would hide its own. */
	private static final Set<String> TAKEN = Set.of("object", "string", "integer", "long", "double", "boolean", "list", "map", "hashmap", "collections", "model", "controller", "service", "repository", "mapper", "autowired", "column", "table",
			"entity", "id", "page", "pageable", "sort", "query", "param", "search", "errors", "flash", "override", "test", "math", "message", "edit", "request", "response", "pattern", "calls", "found", "transactional", "requestmapping",
			"requestparam", "modelattribute", "bindingresult", "bigdecimal", "localdate", "localdatetime", "localtime", "offsetdatetime", "component", "class", "valid", "system", "thread", "exception");
	/** Variables of the generated methods that also receive the primary key. */
	private static final Set<String> LOCALS = Set.of("model", "flash", "found", "count", "request", "values", "errors", "search");
	private static final Pattern PACKAGE = Pattern.compile("[a-z_][a-z0-9_]*(?:\\.[a-z_][a-z0-9_]*)*");
	private static final Pattern NAME = Pattern.compile("(?:[\\p{L}_][\\p{L}\\p{N}_$#]*\\.)?[\\p{L}_][\\p{L}\\p{N}_$#]*");
	private static final Pattern SECRET = Pattern.compile("PASSWORD|PASSWD|PASSWRD|(?:^|_)(?:PWD|PW|SALT|SECRET|TOKEN|RRN|SSN)(?:_|$)|JUMIN|IHIDNUM|RESIDENT|CARD_?NO|ACCOUNT_?NO|CRTFC");
	private static final Pattern CHANGED = Pattern.compile("(?:^|_)(?:UPD\\w*|MOD|MODI\\w*|MDF\\w*|CHG|CHANGE\\w*|LAST)(?:_|$)");
	private static final Pattern STAMP = Pattern.compile("(?:^|_)(?:REG\\w*|FRST|CRT\\w*|CREAT\\w*|INS\\w*)(?:_|$)");
	private static final Pattern FINDABLE = Pattern.compile("(?:^|_)(?:\\w*TITLE|SJ|SUBJECT|\\w*NAME|NM|ID|\\w*USER|WRITER|AUTHOR)$");

	private final Plan plan;
	private final CrudProject project;
	private final Map<String, String> words = new LinkedHashMap<>();
	/** Entity variable, and entity class, which is a VO in eGovFrame projects. */
	private final String var;
	private final String type;
	private final boolean egov;
	private final List<Field> keys;
	private final List<Field> shown;
	private final List<Field> typed;
	private final List<Field> found;

	private CrudWriter(Plan plan, CrudProject project) {
		this.plan = plan;
		this.project = project;
		egov = plan.style == Style.EGOV;
		var = lower(plan.entity);
		type = plan.entity + (egov ? "VO" : "");
		keys = plan.keys();
		shown = plan.shown();
		typed = shown.stream().filter(Field::typed).toList();
		found = plan.search ? searched(plan.fields) : List.of();
	}

	// ---- What the wizard starts with

	static String javaName(String column) {
		String c = column.indexOf('_') < 0 && !column.equals(column.toUpperCase(Locale.ROOT)) ? lower(column) : LinkCheck.camelCase(column.toUpperCase(Locale.ROOT));
		c = c.replaceAll("[^\\p{L}\\p{N}_]", "");
		return c.isEmpty() ? "column" : KEYWORDS.contains(c) ? c + "Value" : Character.isJavaIdentifierStart(c.charAt(0)) ? c : "c" + c;
	}

	static String entityName(String table) {
		String n = javaName(table.toUpperCase(Locale.ROOT).replaceFirst("^(?:TB|TBL|T)_(?=\\p{L})", ""));
		String e = Character.toUpperCase(n.charAt(0)) + n.substring(1);
		return TAKEN.contains(e.toLowerCase(Locale.ROOT)) ? e + "Item" : e;
	}

	static List<Field> fields(Table table) {
		List<Field> all = new ArrayList<>();
		for (Column c : table.columns()) {
			String label = c.comment().replaceAll("[\\p{Cntrl}]+", " ").strip();
			all.add(new Field(c, javaName(c.name()), label.isEmpty() ? c.name() : label.length() > 60 ? label.substring(0, 60) : label, input(c), c.required() && input(c) != Input.AUTO && input(c) != Input.NONE));
		}
		return List.copyOf(all);
	}

	private static Input input(Column c) {
		String n = c.name().toUpperCase(Locale.ROOT);
		String t = javaType(c);
		if (c.generated() || !c.sequence().isEmpty()) {
			return Input.AUTO;
		}
		if (t.isEmpty() || SECRET.matcher(n).find()) {
			return Input.NONE;
		}
		if (temporal(c) && !c.key() && (STAMP.matcher(n).find() || changed(c))) {
			return Input.AUTO;
		}
		return !options(c).isEmpty() ? Input.SELECT : t.equals("String") && (longText(c) || c.length() >= 1000) ? Input.AREA : Input.TEXT;
	}

	/** Columns the search box looks into. */
	static List<Field> searched(List<Field> fields) {
		List<Field> text = fields.stream().filter(f -> f.typed() && f.type().equals("String") && !longText(f.column) && !SECRET.matcher(f.column.name().toUpperCase(Locale.ROOT)).find()).toList();
		List<Field> named = text.stream().filter(f -> f.input == Input.TEXT && !f.column.key() && FINDABLE.matcher(f.column.name().toUpperCase(Locale.ROOT)).find()).toList();
		return (named.isEmpty() ? text.stream().filter(f -> f.input == Input.TEXT).limit(1).toList() : named).stream().limit(3).toList();
	}

	/** Empty for binary columns, which a text form cannot carry. */
	static String javaType(Column c) {
		String t = c.type();
		boolean zone = t.contains("TIME ZONE") || t.equals("TIMESTAMPTZ");
		boolean unsigned = t.contains("UNSIGNED");
		String b = t.replaceAll(" .*", "");
		return switch (b) {
		case "TINYINT", "SMALLINT", "MEDIUMINT", "INT2", "SMALLSERIAL" -> "Integer";
		case "INT", "INTEGER", "INT4", "SERIAL" -> unsigned ? "Long" : "Integer";
		case "BIGINT", "INT8", "BIGSERIAL" -> "Long";
		case "NUMBER", "NUMERIC", "DECIMAL", "DEC" -> c.scale() > 0 || !c.key() && (c.length() == 0 || c.length() > 18) ? "BigDecimal" : c.length() > 0 && c.length() < 10 ? "Integer" : "Long";
		case "FLOAT", "DOUBLE", "REAL", "FLOAT4", "FLOAT8", "BINARY_DOUBLE", "BINARY_FLOAT" -> "Double";
		case "MONEY" -> "BigDecimal";
		case "BOOLEAN", "BOOL" -> "Boolean";
		case "BIT" -> c.length() > 1 ? "" : "Boolean";
		case "DATE" -> "LocalDate";
		case "DATETIME", "TIMESTAMP", "TIMESTAMPTZ", "SMALLDATETIME" -> zone ? "OffsetDateTime" : "LocalDateTime";
		case "TIME" -> "LocalTime";
		case "BLOB", "TINYBLOB", "MEDIUMBLOB", "LONGBLOB", "BINARY", "VARBINARY", "BYTEA", "RAW", "LONG_RAW", "BFILE", "IMAGE", "GEOMETRY", "POINT", "BYTE", "NIBBLE" -> "";
		default -> "String";
		};
	}

	private static boolean temporal(Column c) {
		return javaType(c).startsWith("Local") || javaType(c).startsWith("Offset");
	}

	private static boolean changed(Column c) {
		return CHANGED.matcher(c.name().toUpperCase(Locale.ROOT)).find();
	}

	private static boolean longText(Column c) {
		return c.type().matches("(?:N?CLOB|(?:TINY|MEDIUM|LONG)?TEXT|STRING|LONG|LONGVARCHAR|JSONB?|XML\\w*)");
	}

	private static List<String> options(Column c) {
		return !c.values().isEmpty() ? c.values() : javaType(c).equals("Boolean") ? List.of("true", "false") : c.type().equals("CHAR") && c.length() == 1 && !c.key() ? List.of("Y", "N") : List.of();
	}

	// ---- What stops the wizard

	/** Reasons why no correct code can be made, in the user's words; empty when all is well. */
	static List<String> problems(Plan p) {
		List<String> bad = new ArrayList<>();
		if (p.pack.length() > 200 || !PACKAGE.matcher(p.pack).matches() || List.of(p.pack.split("\\.")).stream().anyMatch(KEYWORDS::contains) || p.pack.matches("javax?(\\..*)?")) {
			bad.add("패키지는 com.example.board처럼 영문 소문자로 적어 주세요.");
		}
		if (!p.entity.matches("[A-Z][A-Za-z0-9]{0,59}")) {
			bad.add("클래스 이름은 Board처럼 영문 대문자로 시작해야 합니다.");
		} else if (TAKEN.contains(p.entity.toLowerCase(Locale.ROOT)) || KEYWORDS.contains(lower(p.entity))) {
			bad.add("클래스 이름 " + p.entity + "은(는) 다른 이름과 겹칩니다. 다른 이름을 적어 주세요.");
		}
		if (!NAME.matcher(p.table.name()).matches() || p.fields.stream().anyMatch(f -> !NAME.matcher(f.column.name()).matches())) {
			bad.add("따옴표가 필요한 테이블이나 컬럼 이름은 지원하지 않습니다.");
		}
		List<Field> keys = p.keys();
		if (keys.isEmpty()) {
			bad.add("기본 키가 없는 테이블은 수정과 삭제를 만들 수 없습니다.");
		} else if (p.style == Style.JPA && keys.size() > 1) {
			bad.add("기본 키가 둘 이상인 테이블은 JPA 형식을 지원하지 않습니다. MyBatis 형식을 골라 주세요.");
		}
		Set<String> names = new HashSet<>();
		for (Field f : p.fields) {
			String c = f.column.name();
			if (!f.shown()) {
				if (f.column.key()) {
					bad.add(c + "은(는) 기본 키라서 빼 놓을 수 없습니다.");
				} else if (f.column.required() && !f.column.hasDefault() && !f.column.generated()) {
					bad.add(c + "은(는) 비워 둘 수 없는 컬럼입니다. 입력 방식을 골라 주세요.");
				}
				continue;
			}
			if (f.type().isEmpty()) {
				bad.add(c + "은(는) 파일이나 이진 자료여서 입력 화면을 만들 수 없습니다. '사용 안 함'으로 두세요.");
			}
			if (!f.java.matches("[a-z][A-Za-z0-9]{0,79}") && !f.java.matches("[\\p{L}_][\\p{L}\\p{N}_]{0,79}") || KEYWORDS.contains(f.java) || Character.isUpperCase(f.java.charAt(0))) {
				bad.add(c + "의 Java 필드 이름 '" + f.java + "'을(를) 쓸 수 없습니다.");
			} else if (f.column.key() && (LOCALS.contains(f.java) || !p.entity.isEmpty() && f.java.equals(lower(p.entity)))) {
				bad.add("기본 키의 Java 필드 이름 " + f.java + "은(는) 만들 코드의 변수와 겹칩니다. 다른 이름을 적어 주세요.");
			} else if (!names.add(f.java)) {
				bad.add("Java 필드 이름 " + f.java + "이(가) 두 번 나옵니다.");
			}
			if (f.label.isBlank() || f.label.length() > 100) {
				bad.add(c + "의 화면 이름을 1자에서 100자까지로 적어 주세요.");
			}
			boolean numbered = f.column.generated() || !f.column.sequence().isEmpty();
			if (f.input == Input.AUTO && !numbered && (f.column.key() || !temporal(f.column) && f.column.required() && !f.column.hasDefault())) {
				bad.add(c + "은(는) DB가 값을 만들지 않습니다(자동 증가, 시퀀스, 기본값 없음). 다른 입력 방식을 골라 주세요.");
			}
			if (f.input != Input.AUTO && f.column.generated()) {
				bad.add(c + "은(는) DB가 값을 만드는 컬럼입니다. '자동 생성'으로 두세요.");
			}
		}
		if (p.fields.stream().noneMatch(f -> f.typed() && !f.column.key())) {
			bad.add("화면에서 입력할 컬럼이 하나도 없습니다.");
		}
		return bad;
	}

	/** Things the user should know before writing, which do not stop it. */
	static List<String> notes(Plan p, CrudProject project, List<Made> files) {
		List<String> notes = new ArrayList<>();
		Set<String> own = files.stream().map(Made::path).collect(Collectors.toSet());
		for (Made m : files) {
			if (m.path.endsWith(".java")) {
				String n = m.name().substring(0, m.name().length() - 5);
				project.classes.getOrDefault(n, List.of()).stream().filter(x -> !own.contains(x)).findFirst()
						.ifPresent(x -> notes.add("같은 이름의 클래스가 다른 곳에 있습니다(" + x + "). Spring 빈 이름이 겹칠 수 있으니 클래스 이름을 바꾸는 것이 안전합니다."));
				if (n.endsWith("Controller")) {
					RouteFinder.requests(m.text).stream().filter(r -> project.urls.getOrDefault(r.url(), List.of()).stream().anyMatch(x -> !own.contains(x))).findFirst()
							.ifPresent(r -> notes.add("주소 " + r.url() + "을(를) 다른 컨트롤러가 이미 쓰고 있습니다. 그대로 쓰면 서버가 시작되지 않을 수 있습니다."));
				}
			}
		}
		if (p.style == Style.MYBATIS && !project.mapperScan) {
			notes.add("@MapperScan 같은 매퍼 등록 설정을 찾지 못했습니다. 설정이 없으면 " + p.entity + "Mapper를 쓸 수 없습니다.");
		}
		if (p.style != Style.JPA && !project.viewPrefixFound) {
			notes.add("화면 폴더 설정을 찾지 못해 " + project.viewPrefix + "를 썼습니다. ViewResolver 설정과 맞는지 확인하세요.");
		}
		if (p.style == Style.JPA && !project.jpa) {
			notes.add("빌드 파일에서 Spring Data JPA를 찾지 못했습니다. 의존성이 없으면 컴파일되지 않습니다.");
		}
		if (!project.validation && p.fields.stream().anyMatch(f -> f.typed() && f.required)) {
			notes.add("Bean Validation 라이브러리가 없어 필수 입력은 " + (p.style == Style.JPA ? "검사하지 않습니다." : "화면에서만 검사합니다."));
		}
		if (p.fields.stream().anyMatch(f -> f.shown() && SECRET.matcher(f.column.name().toUpperCase(Locale.ROOT)).find())) {
			notes.add("비밀번호나 개인 식별 정보로 보이는 컬럼이 들어 있습니다. 목록에는 넣지 않았지만 입력 화면과 조회 결과에는 나옵니다.");
		}
		notes.add("로그인과 권한 검사는 들어 있지 않습니다. 필요하면 프로젝트의 방식으로 추가하세요.");
		return notes;
	}

	// ---- The files

	/** The files for a plan without {@link #problems}. */
	static List<Made> write(Plan plan, CrudProject project) {
		List<String> bad = problems(plan);
		if (!bad.isEmpty()) {
			throw new IllegalArgumentException(bad.get(0));
		}
		return new CrudWriter(plan, project).files();
	}

	private List<Made> files() {
		String e = plan.entity;
		String base = plan.pack;
		String web = egov ? base + ".web" : base;
		String service = egov ? base + ".service" : base;
		String impl = egov ? base + ".service.impl" : base;
		word("base", base);
		word("web", web);
		word("service", service);
		word("impl", impl);
		word("E", e);
		word("T", type);
		word("v", var);
		word("ee", project.ee);
		word("egov", project.egov);
		word("table", plan.table.name());
		word("title", java(title()));
		word("url", "/" + (plan.style == Style.JPA ? "api/" + var + "s" : var));
		word("do", project.urlSuffix);
		word("key", keys.stream().map(k -> k.type() + " " + k.java).collect(Collectors.joining(", ")));
		word("keyNames", names(keys, f -> f.java));
		word("keyWords", names(keys, f -> plain(f.label)));
		List<Made> all = new ArrayList<>();
		if (plan.style == Style.JPA) {
			all.add(java(web, e + "Controller", "목록, 등록, 수정, 삭제 URL", restController()));
			all.add(java(service, e + "Service", "저장과 조회", jpaService()));
			all.add(java(service, type, "컬럼 " + shown.size() + "개", bean(service, type, true)));
			all.add(java(service, e + "Request", "입력으로 받는 값", bean(service, e + "Request", false)));
			all.add(java(service, e + "Search", "검색 조건", search(service)));
			all.add(java(impl, e + "Repository", "JPA 저장소", repository()));
		} else {
			all.add(java(web, e + "Controller", "목록, 등록, 수정, 삭제 URL", controller()));
			all.add(java(service, e + "Service", "인터페이스", service()));
			all.add(java(impl, e + "ServiceImpl", "구현", serviceImpl()));
			all.add(java(service, type, "컬럼 " + shown.size() + "개", bean(service, type, false)));
			all.add(java(service, e + "Search", "검색 조건", search(service)));
			String mapper = e + (egov ? "DAO" : "Mapper");
			all.add(java(impl, mapper, egov ? "SQL 호출" : "SQL 인터페이스", egov ? dao() : mapper()));
			String folder = project.mapperDir.isEmpty() ? project.resourceDir + "/" + (egov ? "mapper/" + var : impl.replace('.', '/')) : project.mapperDir + (project.mapperFlat ? "" : "/" + var);
			String ending = project.perDatabaseFiles && plan.dialect != null ? "_" + plan.dialect.name().toLowerCase(Locale.ROOT) : "";
			all.add(new Made(folder + "/" + e + "Mapper" + ending + ".xml", "SQL " + (plan.paging ? 6 : 5) + "개", xml(egov ? mapper : impl + "." + mapper, service + "." + type)));
			String views = project.webDir + project.viewPrefix.replaceAll("/+$", "") + "/" + var;
			all.add(new Made(views + "/" + var + "List.jsp", "목록" + (found.isEmpty() ? "" : "과 검색") + (plan.paging ? ", 페이지 이동" : ""), listJsp()));
			all.add(new Made(views + "/" + var + "Form.jsp", "등록과 수정", formJsp()));
		}
		all.add(new Made(project.testDir + "/" + impl.replace('.', '/') + "/" + e + "ServiceTest.java", "JUnit " + (old() ? 4 : 5) + " 테스트", test()));
		return List.copyOf(all);
	}

	private boolean old() {
		return project.junit4 && !project.junit5;
	}

	private Made java(String pack, String name, String note, String text) {
		return new Made(project.javaDir + "/" + pack.replace('.', '/') + "/" + name + ".java", note, text);
	}

	private String title() {
		String t = plain(plan.table.comment());
		return t.isEmpty() ? plan.entity : t.length() > 60 ? t.substring(0, 60) : t;
	}

	private void word(String name, String value) {
		words.put(name, value);
	}

	/** Puts the words into the places {@code [[name]]}. What is put in is not searched again. */
	private String fill(String template, String... more) {
		Map<String, String> all = new LinkedHashMap<>(words);
		for (int i = 0; i < more.length; i += 2) {
			all.put(more[i], more[i + 1]);
		}
		return Pattern.compile("\\[\\[(\\w+)\\]\\]").matcher(template).replaceAll(m -> {
			String v = all.get(m.group(1));
			if (v == null) {
				throw new IllegalStateException(m.group(1));
			}
			return Matcher.quoteReplacement(v);
		});
	}

	private static String names(List<Field> fields, Function<Field, String> name) {
		return fields.stream().map(name).collect(Collectors.joining(", "));
	}

	private static String lines(List<Field> fields, Function<Field, String> line) {
		return fields.stream().map(line).collect(Collectors.joining());
	}

	private static String lower(String name) {
		return Character.toLowerCase(name.charAt(0)) + name.substring(1);
	}

	/** Getter and setter names as JavaBeans expects them: {@code xPos} has {@code getxPos}. */
	private static String cap(String field) {
		return field.length() > 1 && Character.isUpperCase(field.charAt(1)) ? field : Character.toUpperCase(field.charAt(0)) + field.substring(1);
	}

	private static String plain(String text) {
		return text.replaceAll("\\p{Cntrl}+", " ").strip();
	}

	/** Text for a Java comment. A backslash could start a unicode escape, and a star with a slash would end the comment. */
	private static String java(String text) {
		return plain(text).replace('\\', '/').replace("*/", "* /");
	}

	/** Text for a JSP page: neither markup nor an expression. */
	private static String html(String text) {
		return plain(text).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;").replace("$", "&#36;").replace("#{", "&#35;{").replace("\\", "&#92;");
	}

	private static String imports(List<Field> fields) {
		return fields.stream().map(Field::type).distinct().sorted().filter(t -> t.equals("BigDecimal") || t.contains("Local") || t.contains("Offset")).map(t -> "import java." + (t.equals("BigDecimal") ? "math." : "time.") + t + ";\n").collect(Collectors.joining());
	}

	private String keyParams(String annotation) {
		return keys.stream().map(k -> fill(annotation, "name", k.java, "date", temporal(k.column) ? "@DateTimeFormat(iso = DateTimeFormat.ISO." + iso(k) + ") " : "") + k.type() + " " + k.java).collect(Collectors.joining(", "));
	}

	/** Bean Validation line for a value the user types, or nothing when the project has no such library. */
	private String checks(Field f) {
		if (!project.validation || !f.typed()) {
			return "";
		}
		boolean text = f.type().equals("String");
		return (f.required ? text ? "\t@NotBlank\n" : "\t@NotNull\n" : "") + (text && f.column.length() > 0 ? "\t@Size(max = " + f.column.length() + ")\n" : "");
	}

	private String checkImports(List<Field> fields) {
		String all = fields.stream().map(this::checks).collect(Collectors.joining());
		return List.of("NotBlank", "NotNull", "Size").stream().filter(n -> all.contains("@" + n)).map(n -> "import " + project.ee + ".validation.constraints." + n + ";\n").collect(Collectors.joining());
	}

	/** The entity, VO or request class: private fields with getters and setters. */
	private String bean(String pack, String name, boolean entity) {
		boolean request = name.endsWith("Request") && !name.equals(type);
		List<Field> own = request ? typed : shown;
		String dates = !entity && own.stream().anyMatch(f -> f.typed() && temporal(f.column)) && plan.style != Style.JPA ? "import org.springframework.format.annotation.DateTimeFormat;\n" : "";
		var b = new StringBuilder("package " + pack + ";\n\n" + imports(own));
		String libs = dates + (entity ? "import " + project.ee + ".persistence.*;\n" : checkImports(own));
		b.append(b.toString().endsWith(";\n\n") || libs.isEmpty() ? "" : "\n").append(libs).append(libs.isEmpty() && !imports(own).isEmpty() ? "\n" : libs.isEmpty() ? "" : "\n");
		b.append("/** ").append(java(title())).append(request ? " 입력 값" : "").append(". 테이블 ").append(plan.table.name()).append(" */\n");
		if (entity) {
			String[] t = plan.table.name().split("\\.");
			b.append("@Entity\n@Table(name = \"" + t[t.length - 1] + "\"" + (t.length > 1 ? ", schema = \"" + t[0] + "\"" : "") + ")\n");
		}
		b.append("public class ").append(name).append(" {\n");
		for (Field f : own) {
			b.append("\t/** ").append(java(f.label)).append(" */\n");
			b.append(entity ? column(f) : checks(f));
			if (!dates.isEmpty() && f.typed() && temporal(f.column)) {
				b.append("\t@DateTimeFormat(iso = DateTimeFormat.ISO.").append(iso(f)).append(")\n");
			}
			b.append("\tprivate ").append(f.type()).append(' ').append(f.java).append(";\n");
		}
		if (entity) {
			String made = lines(own.stream().filter(f -> stamp(f)).toList(), f -> "\t\t" + f.java + " = " + f.type() + ".now();\n");
			String altered = lines(own.stream().filter(f -> stamp(f) && changed(f.column)).toList(), f -> "\t\t" + f.java + " = " + f.type() + ".now();\n");
			b.append(made.isEmpty() ? "" : "\n\t@PrePersist\n\tvoid created() {\n" + made + "\t}\n");
			b.append(altered.isEmpty() ? "" : "\n\t@PreUpdate\n\tvoid changed() {\n" + altered + "\t}\n");
		}
		for (Field f : own) {
			b.append("\n\tpublic ").append(f.type()).append(" get").append(cap(f.java)).append("() {\n\t\treturn ").append(f.java).append(";\n\t}\n");
			b.append("\n\tpublic void set").append(cap(f.java)).append('(').append(f.type()).append(' ').append(f.java).append(") {\n\t\tthis.").append(f.java).append(" = ").append(f.java).append(";\n\t}\n");
		}
		return b.append("}\n").toString();
	}

	private static String iso(Field f) {
		return f.type().equals("LocalTime") ? "TIME" : f.type().equals("LocalDate") ? "DATE" : "DATE_TIME";
	}

	/** A date that the generated code sets itself. */
	private static boolean stamp(Field f) {
		return f.input == Input.AUTO && temporal(f.column) && !f.column.generated() && !f.column.key();
	}

	private static String column(Field f) {
		Column c = f.column;
		String s = c.key() ? "\t@Id\n" : "";
		if (c.key() && !c.sequence().isEmpty()) {
			s += "\t@GeneratedValue(strategy = GenerationType.SEQUENCE, generator = \"" + c.sequence() + "\")\n\t@SequenceGenerator(name = \"" + c.sequence() + "\", sequenceName = \"" + c.sequence() + "\", allocationSize = 1)\n";
		} else if (c.key() && c.generated()) {
			s += "\t@GeneratedValue(strategy = GenerationType.IDENTITY)\n";
		}
		if (c.type().endsWith("CLOB")) {
			s += "\t@Lob\n";
		}
		boolean fromDatabase = f.input == Input.AUTO && !stamp(f) && !c.key();
		return s + "\t@Column(name = \"" + c.name() + "\"" + (fromDatabase ? ", insertable = false, updatable = false" : stamp(f) && !changed(c) ? ", updatable = false" : "") + ")\n";
	}

	private String search(String pack) {
		String pattern = plan.search ? """

					/** LIKE에 쓰는 값. 검색어에 든 %와 _는 글자 그대로 찾습니다. */
					public String getPattern() {
						return "%" + keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
					}

					public String getKeyword() {
						return keyword;
					}

					public void setKeyword(String keyword) {
						this.keyword = keyword == null ? "" : keyword.trim();
					}
				""" : "";
		String paging = plan.paging ? """

					public int getPage() {
						return page;
					}

					public void setPage(int page) {
						this.page = Math.max(1, page);
					}

					public int getSize() {
						return size;
					}

					public void setSize(int size) {
						this.size = Math.min(MAX_SIZE, Math.max(1, size));
					}

					/** 앞에서 건너뛸 줄 수 */
					public long getOffset() {
						return (long) (page - 1) * size;
					}

					/** 이 페이지의 마지막 줄 번호 */
					public long getLast() {
						return (long) page * size;
					}

					public long getTotal() {
						return total;
					}

					public void setTotal(long total) {
						this.total = total;
					}

					public long getPages() {
						return Math.max(1, (total + size - 1) / size);
					}
				""" : "";
		return fill("""
				package [[pack]];

				/** [[title]] 목록의 검색, 정렬, 페이지 조건 */
				public class [[E]]Search {
				[[fields]]	private String sort = "";
					private boolean desc = true;
				[[more]]
					/** 정렬할 필드 이름. 정해 둔 이름만 쓰고, 다른 값이면 기본 키로 정렬합니다. */
					public String getSort() {
						return sort;
					}

					public void setSort(String sort) {
						this.sort = sort == null ? "" : sort;
					}

					public boolean isDesc() {
						return desc;
					}

					public void setDesc(boolean desc) {
						this.desc = desc;
					}
				}
				""", "pack", pack, "fields", (plan.paging ? "\tprivate static final int MAX_SIZE = 100;\n\n\tprivate int page = 1;\n\tprivate int size = 10;\n\tprivate long total;\n" : "") + (plan.search ? "\tprivate String keyword = \"\";\n" : ""),
				"more", paging + pattern);
	}

	// ---- Spring MVC, MyBatis and JSP, also for eGovFrame

	private String mapping(String verb, String path) {
		return egov ? "@RequestMapping(value = \"" + path + "\", method = RequestMethod." + verb.toUpperCase(Locale.ROOT) + ")" : "@" + verb + "Mapping(\"" + path + "\")";
	}

	private String controller() {
		String valid = project.validation ? "@Valid " : "";
		// Dates and numbers that cannot be read are reported here too, so the result is needed even without validation.
		return fill("""
				package [[web]];

				[[imports]]
				/** [[title]] 화면 */
				@Controller
				@RequestMapping("[[url]]")
				public class [[E]]Controller {
					private final [[E]]Service [[v]]Service;

				[[wired]]	public [[E]]Controller([[E]]Service [[v]]Service) {
						this.[[v]]Service = [[v]]Service;
					}

					/** 목록 */
					[[list]]
					public String list(@ModelAttribute("search") [[E]]Search search, Model model) {
						model.addAttribute("[[v]]s", [[v]]Service.find[[E]]s(search));
						return "[[v]]/[[v]]List";
					}

					/** 등록 화면. 기본 키를 주면 수정 화면 */
					[[form]]
					public String form([[optional]], Model model, RedirectAttributes flash) {
						if ([[none]]) {
							model.addAttribute("[[v]]", new [[T]]());
							return "[[v]]/[[v]]Form";
						}
						[[T]] found = [[v]]Service.find[[E]]([[keyNames]]);
						if (found == null) {
							flash.addFlashAttribute("message", "자료를 찾을 수 없습니다.");
							return "redirect:[[url]]/list[[do]]";
						}
						model.addAttribute("[[v]]", found);
						model.addAttribute("edit", true);
						return "[[v]]/[[v]]Form";
					}

					/** 등록 */
					[[insert]]
					public String insert([[valid]]@ModelAttribute("[[v]]") [[T]] [[v]], BindingResult errors, RedirectAttributes flash) {
						if (errors.hasErrors()) {
							return "[[v]]/[[v]]Form";
						}
						[[v]]Service.insert[[E]]([[v]]);
						flash.addFlashAttribute("message", "등록했습니다.");
						return "redirect:[[url]]/list[[do]]";
					}

					/** 수정 */
					[[update]]
					public String update([[valid]]@ModelAttribute("[[v]]") [[T]] [[v]], BindingResult errors, Model model, RedirectAttributes flash) {
						if (errors.hasErrors()) {
							model.addAttribute("edit", true);
							return "[[v]]/[[v]]Form";
						}
						int count = [[v]]Service.update[[E]]([[v]]);
						flash.addFlashAttribute("message", count == 0 ? "자료를 찾을 수 없습니다." : "수정했습니다.");
						return "redirect:[[url]]/list[[do]]";
					}

					/** 삭제 */
					[[delete]]
					public String delete([[needed]], RedirectAttributes flash) {
						int count = [[v]]Service.delete[[E]]([[keyNames]]);
						flash.addFlashAttribute("message", count == 0 ? "자료를 찾을 수 없습니다." : "삭제했습니다.");
						return "redirect:[[url]]/list[[do]]";
					}
				}
				""", "imports", controllerImports(), "wired", egov ? "\t@Autowired\n" : "", "valid", valid, "list", mapping("Get", "/list" + project.urlSuffix), "form", mapping("Get", "/form" + project.urlSuffix), "insert",
				mapping("Post", "/insert" + project.urlSuffix), "update", mapping("Post", "/update" + project.urlSuffix), "delete", mapping("Post", "/delete" + project.urlSuffix), "optional",
				keyParams("@RequestParam(name = \"[[name]]\", required = false) " + dateParam()), "needed", keyParams("@RequestParam(\"[[name]]\") " + dateParam()), "none", keys.stream().map(k -> k.java + " == null").collect(Collectors.joining(" || ")));
	}

	private String dateParam() {
		return keys.stream().anyMatch(k -> temporal(k.column)) ? "[[date]]" : "";
	}

	private String controllerImports() {
		String spring = "org.springframework.";
		String b = "import " + spring + "web.bind.annotation.";
		return imports(keys) + (imports(keys).isEmpty() ? "" : "\n") + (egov ? "import " + spring + "beans.factory.annotation.Autowired;\n" : "") + (dateParam().isEmpty() ? "" : "import " + spring + "format.annotation.DateTimeFormat;\n") + "import " + spring
				+ "stereotype.Controller;\nimport " + spring + "ui.Model;\nimport " + spring + "validation.BindingResult;\n" + (egov ? "" : b + "GetMapping;\n") + b + "ModelAttribute;\n" + (egov ? "" : b + "PostMapping;\n") + b + "RequestMapping;\n"
				+ (egov ? b + "RequestMethod;\n" : "") + b + "RequestParam;\nimport " + spring + "web.servlet.mvc.support.RedirectAttributes;\n"
				+ (project.validation || egov ? "\n" : "") + (project.validation ? "import " + project.ee + ".validation.Valid;\n" : "")
				+ (egov ? fill("import [[service]].[[E]]Search;\nimport [[service]].[[E]]Service;\nimport [[service]].[[T]];\n") : "");
	}

	private String service() {
		return fill("""
				package [[service]];

				[[imports]]import java.util.List;

				/** [[title]] 업무 */
				public interface [[E]]Service {
					/** 조건에 맞는 목록[[counts]] */
					List<[[T]]> find[[E]]s([[E]]Search search);

					/** 한 건. 없으면 null */
					[[T]] find[[E]]([[key]]);

					void insert[[E]]([[T]] [[v]]);

					/** 바뀐 건수. 자료가 없으면 0 */
					int update[[E]]([[T]] [[v]]);

					/** 지운 건수. 자료가 없으면 0 */
					int delete[[E]]([[key]]);
				}
				""", "imports", imports(keys), "counts", plan.paging ? ". 전체 건수는 search.total에 넣습니다." : "");
	}

	private String serviceImpl() {
		String dao = var + (egov ? "DAO" : "Mapper");
		String many = plan.paging ? """
						search.setTotal([[dao]].count[[E]]s(search));
						if (search.getTotal() == 0) {
							return Collections.emptyList();
						}
				""" : "";
		String t = egov ? "" : "\t@Transactional\n";
		return fill("""
				package [[impl]];

				[[imports]][[util]]import java.util.List;

				[[more]]
				[[at]]
				public class [[E]]ServiceImpl [[parent]]implements [[E]]Service {
					private final [[D]] [[dao]];

				[[wired]]	public [[E]]ServiceImpl([[D]] [[dao]]) {
						this.[[dao]] = [[dao]];
					}

					@Override
					public List<[[T]]> find[[E]]s([[E]]Search search) {
				[[many]]		return [[dao]].find[[E]]s(search);
					}

					@Override
					public [[T]] find[[E]]([[key]]) {
						return [[dao]].find[[E]]([[keyNames]]);
					}

					@Override
				[[tx]]	public void insert[[E]]([[T]] [[v]]) {
						[[dao]].insert[[E]]([[v]]);
					}

					@Override
				[[tx]]	public int update[[E]]([[T]] [[v]]) {
						return [[dao]].update[[E]]([[v]]);
					}

					@Override
				[[tx]]	public int delete[[E]]([[key]]) {
						return [[dao]].delete[[E]]([[keyNames]]);
					}
				}
				""", "imports", imports(keys), "util", plan.paging ? "import java.util.Collections;\n" : "", "dao", dao, "D", plan.entity + (egov ? "DAO" : "Mapper"), "many", fill(many, "dao", dao), "tx", t, "wired", egov ? "\t@Autowired\n" : "", "at",
				egov ? "@Service(\"" + var + "Service\")" : "@Service", "parent", egov ? "extends EgovAbstractServiceImpl " : "", "more",
				egov ? fill("""
						import [[egov]].fdl.cmmn.EgovAbstractServiceImpl;
						import org.springframework.beans.factory.annotation.Autowired;
						import org.springframework.stereotype.Service;

						import [[service]].[[E]]Search;
						import [[service]].[[E]]Service;
						import [[service]].[[T]];
						""") : "import org.springframework.stereotype.Service;\nimport org.springframework.transaction.annotation.Transactional;\n");
	}

	private String mapper() {
		return fill("""
				package [[impl]];

				[[imports]]import java.util.List;

				import org.apache.ibatis.annotations.Mapper;
				import org.apache.ibatis.annotations.Param;

				/** [[title]] SQL. 내용은 [[E]]Mapper XML에 있습니다. */
				@Mapper
				public interface [[E]]Mapper {
					List<[[T]]> find[[E]]s([[E]]Search search);
				[[count]]
					[[T]] find[[E]]([[params]]);

					int insert[[E]]([[T]] [[v]]);

					int update[[E]]([[T]] [[v]]);

					int delete[[E]]([[params]]);
				}
				""", "imports", imports(keys), "count", plan.paging ? fill("\n\tlong count[[E]]s([[E]]Search search);\n") : "", "params", keyParams("@Param(\"[[name]]\") "));
	}

	private String dao() {
		String put = lines(keys, k -> "\t\tvalues.put(\"" + k.java + "\", " + k.java + ");\n");
		return fill("""
				package [[impl]];

				[[imports]]import java.util.HashMap;
				import java.util.List;
				import java.util.Map;

				import [[egov]].psl.dataaccess.EgovAbstractMapper;
				import org.springframework.stereotype.Repository;

				import [[service]].[[E]]Search;
				import [[service]].[[T]];

				/** [[title]] SQL 호출. 내용은 [[E]]Mapper XML에 있습니다. */
				@Repository("[[v]]DAO")
				public class [[E]]DAO extends EgovAbstractMapper {
					public List<[[T]]> find[[E]]s([[E]]Search search) {
						return selectList("[[E]]DAO.find[[E]]s", search);
					}
				[[count]]
					public [[T]] find[[E]]([[key]]) {
						return selectOne("[[E]]DAO.find[[E]]", key([[keyNames]]));
					}

					public int insert[[E]]([[T]] [[v]]) {
						return insert("[[E]]DAO.insert[[E]]", [[v]]);
					}

					public int update[[E]]([[T]] [[v]]) {
						return update("[[E]]DAO.update[[E]]", [[v]]);
					}

					public int delete[[E]]([[key]]) {
						return delete("[[E]]DAO.delete[[E]]", key([[keyNames]]));
					}

					private static Map<String, Object> key([[key]]) {
						Map<String, Object> values = new HashMap<>();
				[[put]]		return values;
					}
				}
				""", "imports", imports(keys), "count", plan.paging ? fill("\n\tpublic long count[[E]]s([[E]]Search search) {\n\t\tLong count = selectOne(\"[[E]]DAO.count[[E]]s\", search);\n\t\treturn count;\n\t}\n") : "", "put", put);
	}

	private static String jdbc(Field f) {
		return switch (f.type()) {
		case "Integer" -> "INTEGER";
		case "Long" -> "BIGINT";
		case "BigDecimal" -> "DECIMAL";
		case "Double" -> "DOUBLE";
		case "Boolean" -> "BOOLEAN";
		case "LocalTime" -> "TIME";
		case "LocalDate" -> "DATE";
		case "LocalDateTime" -> "TIMESTAMP";
		case "OffsetDateTime" -> "TIMESTAMP_WITH_TIMEZONE";
		default -> f.column.type().endsWith("CLOB") ? "CLOB" : "VARCHAR";
		};
	}

	/** A bound value. The JDBC type is named because some drivers refuse a null without it. */
	private static String bound(Field f) {
		return "#{" + f.java + ",jdbcType=" + jdbc(f) + "}";
	}

	private String now() {
		return plan.dialect != null && plan.dialect.rownum() ? "SYSDATE" : "CURRENT_TIMESTAMP";
	}

	private String nextValue(String sequence) {
		return plan.dialect == Dialect.POSTGRESQL ? "NEXTVAL('" + sequence + "')" : plan.dialect == Dialect.HSQL ? "NEXT VALUE FOR " + sequence : sequence + ".NEXTVAL";
	}

	private String xml(String namespace, String bean) {
		String columns = names(shown, f -> f.column.name());
		String where = lines(keys, k -> (k == keys.get(0) ? "\t\tWHERE " : "\t\t  AND ") + k.column.name() + " = " + bound(k) + "\n");
		String filter = found.isEmpty() ? "" : "\t\t<where>\n\t\t\t<if test='keyword != null and keyword != \"\"'>\n\t\t\t\t" + found.stream().map(f -> f.column.name() + " LIKE #{pattern} ESCAPE '!'").collect(Collectors.joining("\n\t\t\t\tOR "))
				+ "\n\t\t\t</if>\n\t\t</where>\n";
		String tie = keys.stream().map(k -> k.column.name()).collect(Collectors.joining(", "));
		String order = "\t\tORDER BY\n\t\t<choose>\n" + lines(listed(), f -> "\t\t\t<when test='sort == \"" + f.java + "\"'>" + f.column.name() + "</when>\n") + "\t\t\t<otherwise>" + keys.get(0).column.name() + "</otherwise>\n\t\t</choose>\n"
				+ "\t\t<choose>\n\t\t\t<when test=\"desc\">DESC</when>\n\t\t\t<otherwise>ASC</otherwise>\n\t\t</choose>\n\t\t, " + tie + "\n";
		String list = "\t\tSELECT " + columns + "\n\t\tFROM " + plan.table.name() + "\n" + filter + order;
		if (plan.paging) {
			list = plan.dialect != null && plan.dialect.rownum()
					? "\t\tSELECT " + columns + "\n\t\tFROM ( SELECT P.*, ROWNUM AS ROW_NO_ FROM (\n" + list + "\t\t) P WHERE ROWNUM &lt;= #{last} ) R\n\t\tWHERE ROW_NO_ &gt; #{offset}\n\t\tORDER BY ROW_NO_\n"
					: list + "\t\tLIMIT #{size} OFFSET #{offset}\n";
		}
		// What the database fills in by itself is left out of the INSERT.
		List<Field> into = shown.stream().filter(f -> f.typed() || stamp(f) || !f.column.sequence().isEmpty()).toList();
		List<Field> set = shown.stream().filter(f -> !f.column.key() && (f.typed() || stamp(f) && changed(f.column))).toList();
		return fill("""
				<?xml version="1.0" encoding="UTF-8"?>
				<!DOCTYPE mapper PUBLIC "-//mybatis.org//DTD Mapper 3.0//EN" "https://mybatis.org/dtd/mybatis-3-mapper.dtd">
				<mapper namespace="[[namespace]]">

					<resultMap id="[[v]]" type="[[bean]]">
				[[results]]	</resultMap>

					<select id="find[[E]]s" parameterType="[[searchType]]" resultMap="[[v]]">
				[[list]]	</select>

				[[count]]	<select id="find[[E]]" resultMap="[[v]]">
						SELECT [[columns]]
						FROM [[table]]
				[[where]]	</select>

					<insert id="insert[[E]]" parameterType="[[bean]]">
						INSERT INTO [[table]] ([[into]])
						VALUES ([[values]])
					</insert>

					<update id="update[[E]]" parameterType="[[bean]]">
						UPDATE [[table]]
						SET [[set]]
				[[where]]	</update>

					<delete id="delete[[E]]">
						DELETE FROM [[table]]
				[[where]]	</delete>

				</mapper>
				""", "namespace", namespace, "bean", bean, "searchType", (egov ? plan.pack + ".service" : plan.pack) + "." + plan.entity + "Search", "results",
				lines(shown.stream().sorted((a, b) -> Boolean.compare(b.column.key(), a.column.key())).toList(),
						f -> "\t\t<" + (f.column.key() ? "id" : "result") + " property=\"" + f.java + "\" column=\"" + f.column.name() + "\"" + (jdbc(f).equals("CLOB") ? " jdbcType=\"CLOB\"" : "") + "/>\n"),
				"list", list, "count",
				plan.paging ? fill("\t<select id=\"count[[E]]s\" parameterType=\"[[type]]\" resultType=\"long\">\n\t\tSELECT COUNT(*)\n\t\tFROM [[table]]\n[[filter]]\t</select>\n\n", "type", (egov ? plan.pack + ".service" : plan.pack) + "." + plan.entity + "Search", "filter", filter)
						: "",
				"columns", columns, "where", where, "into", names(into, f -> f.column.name()), "values", names(into, f -> f.typed() ? bound(f) : stamp(f) ? now() : nextValue(f.column.sequence())), "set",
				set.stream().map(f -> f.column.name() + " = " + (stamp(f) ? now() : bound(f))).collect(Collectors.joining(",\n\t\t\t")));
	}

	/** Columns of the list screen: short values only, and nothing secret. */
	private List<Field> listed() {
		return shown.stream().filter(f -> f.column.key() || f.input != Input.AREA && !longText(f.column) && !SECRET.matcher(f.column.name().toUpperCase(Locale.ROOT)).find()).toList();
	}

	private String page(String title, String body) {
		return fill("""
				<%@ page language="java" contentType="text/html; charset=UTF-8" pageEncoding="UTF-8" %>
				<%@ taglib prefix="c" uri="[[jstl]]" %>
				""" + (title.equals("입력") ? "<%@ taglib prefix=\"spring\" uri=\"http://www.springframework.org/tags\" %>\n" : "") + """
				<!DOCTYPE html>
				<html lang="ko">
				<head>
					<meta charset="UTF-8">
					<title>[[head]] [[what]]</title>
				</head>
				<body>
				<h1>[[head]] [[what]]</h1>
				""", "jstl", project.jstl, "head", html(title()), "what", title) + body + "</body>\n</html>\n";
	}

	/** Address of a page with parameters, put into the page variable {@code link}. */
	private String link(String indent, String path, String... params) {
		var b = new StringBuilder(indent + fill("<c:url var=\"link\" value=\"[[url]]/") + path + project.urlSuffix + "\">\n");
		for (int i = 0; i < params.length; i += 2) {
			b.append(indent).append("\t<c:param name=\"").append(params[i]).append("\" value=\"").append(params[i + 1]).append("\"/>\n");
		}
		return b.append(indent).append("</c:url>\n").toString();
	}

	private static final String HREF = "<c:out value='${link}'/>";

	private String listJsp() {
		var b = new StringBuilder("<c:if test=\"${not empty message}\"><p role=\"status\"><c:out value=\"${message}\"/></p></c:if>\n\n");
		if (!found.isEmpty()) {
			b.append(fill("""
					<form method="get" action="<c:url value='[[url]]/list[[do]]'/>">
						<label for="keyword">[[names]]</label>
						<input type="search" id="keyword" name="keyword" value="<c:out value='${search.keyword}'/>">
						<button type="submit">검색</button>
					</form>

					""", "names", html(names(found, Field::label))));
		}
		List<String> keep = new ArrayList<>();
		if (!found.isEmpty()) {
			keep.addAll(List.of("keyword", "${search.keyword}"));
		}
		b.append("<table>\n\t<thead>\n\t\t<tr>\n");
		for (Field f : listed()) {
			List<String> params = new ArrayList<>(keep);
			params.addAll(List.of("sort", f.java, "desc", "${search.sort eq '" + f.java + "' and not search.desc}"));
			b.append("\t\t\t<th scope=\"col\">\n").append(link("\t\t\t\t", "list", params.toArray(String[]::new))).append("\t\t\t\t<a href=\"" + HREF + "\">").append(html(f.label)).append("</a>\n\t\t\t</th>\n");
		}
		b.append("\t\t</tr>\n\t</thead>\n\t<tbody>\n").append(fill("\t\t<c:forEach items=\"${[[v]]s}\" var=\"row\">\n\t\t\t<tr>\n"));
		List<String> key = new ArrayList<>();
		keys.forEach(k -> key.addAll(List.of(k.java, "${row." + k.java + "}")));
		Field linked = listed().stream().filter(f -> !f.column.key() && f.type().equals("String")).findFirst().orElse(keys.get(0));
		for (Field f : listed()) {
			String value = "<c:out value=\"${row." + f.java + "}\"/>";
			// An empty value would leave nothing to click on.
			String text = f == linked ? "<c:out value=\"${empty row." + f.java + " ? '(내용 없음)' : row." + f.java + "}\"/>" : value;
			b.append(f == linked ? "\t\t\t\t<td>\n" + link("\t\t\t\t\t", "form", key.toArray(String[]::new)) + "\t\t\t\t\t<a href=\"" + HREF + "\">" + text + "</a>\n\t\t\t\t</td>\n" : "\t\t\t\t<td>" + value + "</td>\n");
		}
		b.append(fill("\t\t\t</tr>\n\t\t</c:forEach>\n\t\t<c:if test=\"${empty [[v]]s}\"><tr><td colspan=\"" + listed().size() + "\">자료가 없습니다.</td></tr></c:if>\n\t</tbody>\n</table>\n\n"));
		if (plan.paging) {
			List<String> params = new ArrayList<>(keep);
			params.addAll(List.of("sort", "${search.sort}", "desc", "${search.desc}", "size", "${search.size}", "page"));
			List<String> before = new ArrayList<>(params);
			before.add("${search.page - 1}");
			List<String> after = new ArrayList<>(params);
			after.add("${search.page + 1}");
			b.append("<nav aria-label=\"페이지 이동\">\n\t<c:if test=\"${search.page gt 1}\">\n").append(link("\t\t", "list", before.toArray(String[]::new))).append("\t\t<a href=\"" + HREF + "\">이전</a>\n\t</c:if>\n");
			b.append("\t<span><c:out value=\"${search.page}\"/> / <c:out value=\"${search.pages}\"/> 페이지, 모두 <c:out value=\"${search.total}\"/>건</span>\n");
			b.append("\t<c:if test=\"${search.page lt search.pages}\">\n").append(link("\t\t", "list", after.toArray(String[]::new))).append("\t\t<a href=\"" + HREF + "\">다음</a>\n\t</c:if>\n</nav>\n\n");
		}
		return page("목록", b.append(fill("<p><a href=\"<c:url value='[[url]]/form[[do]]'/>\">등록</a></p>\n")).toString());
	}

	private static final String CSRF = "\t<c:if test=\"${not empty _csrf}\"><input type=\"hidden\" name=\"<c:out value='${_csrf.parameterName}'/>\" value=\"<c:out value='${_csrf.token}'/>\"></c:if>\n";

	private String formJsp() {
		var b = new StringBuilder(fill("""
				<spring:hasBindErrors name="[[v]]">
					<p role="alert">입력한 값을 확인하세요:
						<c:forEach items="${errors.fieldErrors}" var="error"><c:out value="${error.field}"/> </c:forEach>
					</p>
				</spring:hasBindErrors>

				<c:url var="save" value="${edit ? '[[url]]/update[[do]]' : '[[url]]/insert[[do]]'}"/>
				<form method="post" action="<c:out value='${save}'/>">
				""")).append(CSRF);
		String hidden = lines(keys, k -> "\t" + fill("<input type=\"hidden\" name=\"[[k]]\" value=\"<c:out value='${[[v]].[[k]]}'/>\">\n", "k", k.java));
		for (Field f : keys) {
			if (!f.typed()) {
				b.append("\t<c:if test=\"${edit}\">").append(fill("<input type=\"hidden\" name=\"[[k]]\" value=\"<c:out value='${[[v]].[[k]]}'/>\">", "k", f.java)).append("</c:if>\n");
			}
		}
		for (Field f : typed) {
			b.append("\t<p>\n\t\t<label for=\"").append(f.java).append("\">").append(html(f.label)).append("</label>\n\t\t").append(control(f)).append("\n\t</p>\n");
		}
		b.append(fill("""
					<button type="submit">저장</button>
					<a href="<c:url value='[[url]]/list[[do]]'/>">목록</a>
				</form>

				<c:if test="${edit}">
					<form method="post" action="<c:url value='[[url]]/delete[[do]]'/>" onsubmit="return confirm('삭제할까요?');">
				""")).append(CSRF.indent(0).replaceFirst("^\t", "\t\t")).append(hidden.replaceAll("(?m)^\t", "\t\t")).append("\t\t<button type=\"submit\">삭제</button>\n\t</form>\n</c:if>\n");
		return page("입력", b.toString());
	}

	private String control(Field f) {
		String value = "${" + var + "." + f.java + "}";
		String need = f.required || f.column.key() ? " required" : "";
		String name = " id=\"" + f.java + "\" name=\"" + f.java + "\"";
		String max = f.type().equals("String") && f.column.length() > 0 ? " maxlength=\"" + f.column.length() + "\"" : "";
		if (f.input == Input.AREA) {
			return "<textarea" + name + " rows=\"10\" cols=\"80\"" + max + need + "><c:out value=\"" + value + "\"/></textarea>";
		}
		if (f.input == Input.SELECT) {
			List<String> options = options(f.column);
			var b = new StringBuilder("<select" + name + need + ">\n\t\t\t<option value=\"\">선택</option>\n");
			for (String o : options) {
				// Enum values come from the DDL; an apostrophe would end the string of the expression.
				b.append("\t\t\t<option value=\"").append(html(o)).append('"').append(o.matches("[\\p{L}\\p{N} _.-]*") ? "${" + var + "." + f.java + " eq '" + o + "' ? ' selected' : ''}" : "").append('>').append(html(o)).append("</option>\n");
			}
			if (options.isEmpty()) {
				b.append("\t\t\t<%-- 고를 수 있는 값을 여기에 추가하세요. --%>\n\t\t\t<c:if test=\"${not empty ").append(var).append('.').append(f.java).append("}\"><option value=\"<c:out value='").append(value).append("'/>\" selected><c:out value=\"").append(value).append("\"/></option></c:if>\n");
			}
			return b.append("\t\t</select>").toString();
		}
		boolean secret = SECRET.matcher(f.column.name().toUpperCase(Locale.ROOT)).find();
		String kind = secret ? "password\" autocomplete=\"off" : switch (f.type()) {
		case "Integer", "Long" -> "number";
		case "BigDecimal", "Double" -> "number\" step=\"any";
		case "LocalDateTime" -> "datetime-local\" step=\"1";
		case "LocalDate" -> "date";
		case "LocalTime" -> "time\" step=\"1";
		default -> "text";
		};
		return "<input type=\"" + kind + "\"" + name + " value=\"<c:out value='" + value + "'/>\"" + max + need + (f.column.key() ? "${edit ? ' readonly' : ''}" : "") + ">";
	}

	// ---- Spring Data JPA and REST

	private String restController() {
		Field k = keys.get(0);
		return fill("""
				package [[web]];

				[[keyImport]]import java.util.List;

				import org.springframework.http.HttpStatus;
				import org.springframework.http.ResponseEntity;
				import org.springframework.web.bind.annotation.DeleteMapping;
				import org.springframework.web.bind.annotation.GetMapping;
				import org.springframework.web.bind.annotation.PathVariable;
				import org.springframework.web.bind.annotation.PostMapping;
				import org.springframework.web.bind.annotation.PutMapping;
				import org.springframework.web.bind.annotation.RequestBody;
				import org.springframework.web.bind.annotation.RequestMapping;
				import org.springframework.web.bind.annotation.RestController;
				[[validImport]]
				/** [[title]] REST API */
				@RestController
				@RequestMapping("[[url]]")
				public class [[E]]Controller {
					private final [[E]]Service [[v]]Service;

					public [[E]]Controller([[E]]Service [[v]]Service) {
						this.[[v]]Service = [[v]]Service;
					}

					/** 목록[[counts]] */
					@GetMapping
					public ResponseEntity<List<[[T]]>> list([[E]]Search search) {
						List<[[T]]> found = [[v]]Service.find[[E]]s(search);
						return ResponseEntity.ok()[[header]].body(found);
					}

					@GetMapping("/{[[k]]}")
					public ResponseEntity<[[T]]> get([[path]]) {
						return answer([[v]]Service.find[[E]]([[k]]));
					}

					@PostMapping
					public ResponseEntity<[[T]]> insert([[valid]]@RequestBody [[E]]Request request) {
						[[T]] saved = [[v]]Service.insert[[E]](request);
						return saved == null ? ResponseEntity.status(HttpStatus.CONFLICT).build() : ResponseEntity.status(HttpStatus.CREATED).body(saved);
					}

					@PutMapping("/{[[k]]}")
					public ResponseEntity<[[T]]> update([[path]], [[valid]]@RequestBody [[E]]Request request) {
						return answer([[v]]Service.update[[E]]([[k]], request));
					}

					@DeleteMapping("/{[[k]]}")
					public ResponseEntity<Void> delete([[path]]) {
						return [[v]]Service.delete[[E]]([[k]]) ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
					}

					private static ResponseEntity<[[T]]> answer([[T]] found) {
						return found == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(found);
					}
				}
				""", "keyImport", imports(keys), "k", k.java, "path", "@PathVariable(\"" + k.java + "\") " + k.type() + " " + k.java, "valid", project.validation ? "@Valid " : "", "validImport",
				project.validation ? "\nimport " + project.ee + ".validation.Valid;\n" : "", "counts", plan.paging ? ". 전체 건수는 X-Total-Count 머리글에 있습니다." : "", "header", plan.paging ? ".header(\"X-Total-Count\", String.valueOf(search.getTotal()))" : "");
	}

	private String jpaService() {
		Field k = keys.get(0);
		String copy = lines(typed.stream().filter(f -> !f.column.key()).toList(), f -> "\t\t" + var + ".set" + cap(f.java) + "(request.get" + cap(f.java) + "());\n");
		String source = found.isEmpty() ? "[[r]].findAll([[by]])" : "search.getKeyword().isEmpty() ? [[r]].findAll([[by]]) : [[r]].search(search.getPattern(), [[by]])";
		String list = plan.paging ? "\t\tPageable page = PageRequest.of(search.getPage() - 1, search.getSize(), sort);\n\t\tPage<[[T]]> found = " + source.replace("[[by]]", "page") + ";\n\t\tsearch.setTotal(found.getTotalElements());\n\t\treturn found.getContent();\n"
				: "\t\treturn " + source.replace("[[by]]", "sort") + ";\n";
		return fill("""
				package [[service]];

				[[keyImport]]import java.util.Arrays;
				import java.util.List;

				[[data]]import org.springframework.data.domain.Sort;
				import org.springframework.stereotype.Service;
				import org.springframework.transaction.annotation.Transactional;

				/** [[title]] 업무 */
				@Service
				public class [[E]]Service {
					/** 정렬에 쓸 수 있는 필드 */
					private static final List<String> SORTS = Arrays.asList([[sorts]]);

					private final [[E]]Repository [[v]]Repository;

					public [[E]]Service([[E]]Repository [[v]]Repository) {
						this.[[v]]Repository = [[v]]Repository;
					}

					@Transactional(readOnly = true)
					public List<[[T]]> find[[E]]s([[E]]Search search) {
						String by = SORTS.contains(search.getSort()) ? search.getSort() : "[[k]]";
						Sort sort = Sort.by(search.isDesc() ? Sort.Direction.DESC : Sort.Direction.ASC, by);
				[[list]]	}

					/** 한 건. 없으면 null */
					@Transactional(readOnly = true)
					public [[T]] find[[E]]([[key]]) {
						return [[r]].findById([[k]]).orElse(null);
					}

				[[insertDoc]]	@Transactional
					public [[T]] insert[[E]]([[E]]Request request) {
				[[exists]]		[[T]] [[v]] = new [[T]]();
				[[setKey]]		copy(request, [[v]]);
						return [[r]].save([[v]]);
					}

					/** 바꾼 자료. 없으면 null */
					@Transactional
					public [[T]] update[[E]]([[key]], [[E]]Request request) {
						[[T]] [[v]] = [[r]].findById([[k]]).orElse(null);
						if ([[v]] == null) {
							return null;
						}
						copy(request, [[v]]);
						return [[r]].save([[v]]);
					}

					/** 자료가 없으면 false */
					@Transactional
					public boolean delete[[E]]([[key]]) {
						if (![[r]].existsById([[k]])) {
							return false;
						}
						[[r]].deleteById([[k]]);
						return true;
					}

					private static void copy([[E]]Request request, [[T]] [[v]]) {
				[[copy]]	}
				}
				""", "keyImport", imports(keys), "data", plan.paging ? "import org.springframework.data.domain.Page;\nimport org.springframework.data.domain.PageRequest;\nimport org.springframework.data.domain.Pageable;\n" : "", "sorts",
				names(listed(), f -> '"' + f.java + '"'), "k", k.java, "r", var + "Repository", "list", fill(list, "r", var + "Repository"), "copy", copy, "insertDoc", k.typed() ? "\t/** 등록한 자료. 같은 기본 키가 이미 있으면 null */\n" : "", "exists",
				k.typed() ? fill("\t\tif (request.get[[K]]() == null || [[v]]Repository.existsById(request.get[[K]]())) {\n\t\t\treturn null;\n\t\t}\n", "K", cap(k.java)) : "", "setKey",
				k.typed() ? fill("\t\t[[v]].set[[K]](request.get[[K]]());\n", "K", cap(k.java)) : "");
	}

	private String repository() {
		String result = plan.paging ? "Page" : "List";
		String by = plan.paging ? "Pageable page" : "Sort sort";
		String search = found.isEmpty() ? "" : fill("\t/** 검색어에 든 특수 문자는 [[E]]Search가 !로 막습니다. */\n\t@Query(\"select x from [[T]] x where [[where]]\")\n\t[[result]]<[[T]]> search(@Param(\"pattern\") String pattern, [[by]]);\n", "where",
				found.stream().map(f -> "x." + f.java + " like :pattern escape '!'").collect(Collectors.joining(" or ")), "result", result, "by", by);
		String data = "import org.springframework.data.";
		return fill("""
				package [[impl]];

				[[imports]]
				/** [[title]] 저장소 */
				public interface [[E]]Repository extends JpaRepository<[[T]], [[K]]> {
				[[search]]}
				""", "imports", imports(keys) + (search.isEmpty() ? data + "jpa.repository.JpaRepository;\n"
				: (plan.paging ? "" : "import java.util.List;\n\n") + (plan.paging ? data + "domain.Page;\n" + data + "domain.Pageable;\n" : data + "domain.Sort;\n") + data + "jpa.repository.JpaRepository;\n" + data + "jpa.repository.Query;\n" + data
						+ "repository.query.Param;\n"),
				"K", keys.get(0).type(), "search", search);
	}

	// ---- The test, which needs neither a database nor a mocking library

	private String test() {
		boolean jpa = plan.style == Style.JPA;
		String dao = plan.entity + (egov ? "DAO" : jpa ? "Repository" : "Mapper");
		String make = egov ? fill("""
						return new [[D]]() {
							@Override
							public int insert[[E]]([[T]] [[v]]) {
								calls.add("insert[[E]]");
								return 1;
							}

							@Override
							public int delete[[E]]([[key]]) {
								calls.add("delete[[E]]");
								return 0;
							}
						};
				""", "D", dao) : fill("""
						return ([[D]]) Proxy.newProxyInstance([[D]].class.getClassLoader(), new Class<?>[] { [[D]].class }, (proxy, method, args) -> {
							calls.add(method.getName());
							return [[answer]];
						});
				""", "D", dao, "answer", jpa ? "method.getReturnType() == boolean.class ? (Object) false : method.getName().equals(\"save\") ? args[0] : null" : "method.getReturnType() == int.class ? (Object) 0 : method.getReturnType() == long.class ? (Object) 0L : null");
		String nulls = names(keys, f -> "null");
		Field k = keys.get(0);
		String one = switch (k.type()) {
		case "Integer" -> "1";
		case "Long" -> "1L";
		case "String" -> "\"1\"";
		default -> k.type().startsWith("Big") ? "BigDecimal.ONE" : k.type().equals("Double") ? "1.0" : k.type() + ".now()";
		};
		String body = jpa ? fill("""
					@Test
					public void insertSaves() {
						[[E]]Request request = new [[E]]Request();
				[[set]]		new [[S]](store()).insert[[E]](request);
						assertEquals("save", calls.get(calls.size() - 1));
					}

					@Test
					public void deletingWhatIsNotThereChangesNothing() {
						assertEquals(false, new [[S]](store()).delete[[E]]([[one]]));
						assertEquals(Arrays.asList("existsById"), calls);
					}
				""", "S", plan.entity + "Service", "one", one, "set", k.typed() ? "\t\trequest.set" + cap(k.java) + "(" + one + ");\n" : "") : fill("""
					@Test
					public void insertCallsTheMapperOnce() {
						new [[S]](store()).insert[[E]](new [[T]]());
						assertEquals(Arrays.asList("insert[[E]]"), calls);
					}

					@Test
					public void deletingWhatIsNotThereAnswersZero() {
						assertEquals(0, new [[S]](store()).delete[[E]]([[nulls]]));
						assertEquals(Arrays.asList("delete[[E]]"), calls);
					}
				""", "S", plan.entity + "ServiceImpl", "nulls", nulls);
		String paging = plan.paging ? fill("""

					@Test
					public void pagesStartAtOneAndStayBelowTheLimit() {
						[[E]]Search search = new [[E]]Search();
						search.setPage(0);
						search.setSize(1000);
						assertEquals(0, search.getOffset());
						assertEquals(100, search.getSize());
					}
				""") : "";
		String like = found.isEmpty() ? "" : fill("""

					@Test
					public void percentSignsAreSearchedLiterally() {
						[[E]]Search search = new [[E]]Search();
						search.setKeyword("5%");
						assertEquals("%5!%%", search.getPattern());
					}
				""");
		return fill("""
				package [[impl]];

				import static [[assert]].assertEquals;

				[[proxy]][[keyImport]]import java.util.ArrayList;
				import java.util.Arrays;
				import java.util.List;

				import [[test]];
				[[own]]
				public class [[E]]ServiceTest {
					private final List<String> calls = new ArrayList<>();

					private [[D]] store() {
				[[make]]	}

				[[body]]}
				""", "assert", old() ? "org.junit.Assert" : "org.junit.jupiter.api.Assertions", "test", old() ? "org.junit.Test" : "org.junit.jupiter.api.Test", "proxy", egov ? "" : "import java.lang.reflect.Proxy;\n", "keyImport", jpa || egov ? imports(keys) : "", "own",
				egov ? fill("\nimport [[service]].[[E]]Search;\nimport [[service]].[[T]];\n") : "", "D", dao, "make", make, "body", body + paging + like);
	}
}
