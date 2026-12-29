package lane;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import lane.TableSource.Dialect;
import lane.TableSource.Table;

/** The habits of a project that new code has to follow: folders, address ending, view folder, javax or jakarta, eGovFrame, and the names already taken. */
final class CrudProject {
	private static final Pattern DB_TYPE = Pattern.compile("(?im)^[ \\t]*[\\w.-]*db[._-]?type[ \\t]*[=:][ \\t]*([\\w-]+)");
	private static final Pattern JDBC = Pattern.compile("(?im)^[ \\t]*[\\w.-]*url[ \\t]*[=:][ \\t]*\"?jdbc:(\\w+)");
	private static final Pattern VIEW_PREFIX = Pattern.compile("p:prefix\\s*=\\s*\"(/[^\"]*)\"|name\\s*=\\s*\"prefix\"\\s+value\\s*=\\s*\"(/[^\"]*)\"|(?m)^\\s*(?:spring\\.mvc\\.view\\.)?prefix\\s*[:=]\\s*(/\\S*)|\\.jsp\\(\\s*\"(/[^\"]*)\"|setPrefix\\(\\s*\"(/[^\"]*)\"");
	private static final Pattern EGOV = Pattern.compile("\\bimport\\s+([\\w.]+)\\.fdl\\.cmmn\\.EgovAbstractServiceImpl\\s*;");
	private static final Pattern PACKAGE = Pattern.compile("(?m)^\\s*package\\s+([\\w.]+)\\s*;");

	final Path root;
	/** Folders relative to the project, with forward slashes and no slash at the end. */
	String javaDir = "src/main/java";
	String testDir = "src/test/java";
	String resourceDir = "src/main/resources";
	String webDir = "src/main/webapp";
	/** Folder for mapper XML files; empty when they should lie beside the mapper interface's package, where MyBatis finds them without settings. */
	String mapperDir = "";
	/** All mapper files lie in {@link #mapperDir} itself, without a folder for each subject. */
	boolean mapperFlat;
	/** The project keeps one mapper file per database, with names such as {@code Board_hsql.xml}. */
	boolean perDatabaseFiles;
	String viewPrefix = "/WEB-INF/jsp/";
	boolean viewPrefixFound;
	String urlSuffix = "";
	String jstl = "http://java.sun.com/jsp/jstl/core";
	String basePackage = "com.example";
	/** {@code jakarta} or {@code javax}. */
	String ee = "jakarta";
	/** Package before {@code .fdl.cmmn}, or empty when the project does not use eGovFrame. */
	String egov = "";
	boolean validation;
	boolean mapperScan;
	boolean jpa;
	boolean junit5;
	boolean junit4;
	Dialect dialect;
	final List<Table> tables = new ArrayList<>();
	/** Simple class name to its files, relative to the project. */
	final Map<String, List<String>> classes = new HashMap<>();
	/** Address to the controller files that answer it. */
	final Map<String, List<String>> urls = new HashMap<>();

	/** Reads the project. Takes time on large projects: do not call it on the UI thread. */
	CrudProject(Path root) throws IOException {
		this.root = root;
		List<Path> mappers = new ArrayList<>();
		List<String> mapperTypes = new ArrayList<>();
		List<String> controllers = new ArrayList<>();
		String[] boot = { "" };
		int[] ee = new int[2];
		Files.walkFileTree(root, new SimpleFileVisitor<>() {
			@Override
			public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes a) {
				String n = dir.getFileName() == null ? "" : dir.getFileName().toString();
				if (!dir.equals(root) && (n.startsWith(".") || RouteFinder.SKIP.contains(n))) {
					return FileVisitResult.SKIP_SUBTREE;
				}
				if (n.equals("WEB-INF")) {
					webDir = relative(dir.getParent());
				}
				return FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult visitFile(Path file, BasicFileAttributes a) throws IOException {
				String n = file.getFileName().toString();
				if (n.endsWith(".java")) {
					String text = Source.blank(Source.read(file), false);
					classes.computeIfAbsent(n.substring(0, n.length() - 5), k -> new ArrayList<>()).add(relative(file));
					java(file, text, controllers, boot, ee);
				} else if (n.endsWith(".xml") || n.endsWith(".properties") || n.endsWith(".yml") || n.endsWith(".yaml") || n.endsWith(".gradle") || n.endsWith(".kts") || n.equals(".classpath")) {
					String text = n.endsWith(".xml") ? LinkCheck.blankXmlComments(Source.read(file)) : Source.read(file);
					Matcher ns = RouteFinder.NAMESPACE.matcher(text);
					if (n.endsWith(".xml") && ns.find()) {
						mappers.add(file);
						mapperTypes.add(ns.group(1));
					} else {
						settings(n, text, ee);
					}
				} else if (n.endsWith(".sql")) {
					tables.addAll(TableSource.read(file, root));
				} else if (n.endsWith(".jsp") && Source.read(file).contains("\"jakarta.tags.core\"")) {
					jstl = "jakarta.tags.core";
				}
				return FileVisitResult.CONTINUE;
			}

			@Override
			public FileVisitResult visitFileFailed(Path file, IOException e) {
				return FileVisitResult.CONTINUE;
			}
		});
		this.ee = ee[0] > ee[1] ? "javax" : "jakarta";
		folders();
		basePackage = !boot[0].isEmpty() ? boot[0] : controllers.isEmpty() ? basePackage : common(controllers, "\\.", ".", basePackage);
		mapperFolder(mappers, mapperTypes);
	}

	private String relative(Path p) {
		return root.relativize(p).toString().replace('\\', '/');
	}

	private void java(Path file, String text, List<String> controllers, String[] boot, int[] ee) {
		Matcher p = PACKAGE.matcher(text);
		String pack = p.find() ? p.group(1) : "";
		if (text.contains("@SpringBootApplication") && !pack.isEmpty()) {
			boot[0] = pack;
		}
		for (var r : RouteFinder.requests(text)) {
			urls.computeIfAbsent(r.url(), k -> new ArrayList<>()).add(relative(file));
		}
		if (text.contains("Controller") && !RouteFinder.requests(text).isEmpty() && !pack.isEmpty()) {
			// New code gets a package beside those of other subjects, so a layer and the subject itself are cut off.
			String subject = file.getFileName().toString().replaceFirst("Controller\\.java$", "").toLowerCase(Locale.ROOT);
			controllers.add(pack.replaceFirst("\\.(?:web|controllers?)$", "").replaceFirst("\\." + Pattern.quote(subject) + "$", ""));
		}
		Matcher e = EGOV.matcher(text);
		if (e.find()) {
			egov = e.group(1);
		}
		ee[0] += count(text, "import javax\\.(?:servlet|persistence|validation|annotation)\\.");
		ee[1] += count(text, "import jakarta\\.");
		mapperScan |= text.contains("@MapperScan") || text.contains("MapperScannerConfigurer");
		view(text);
	}

	private void settings(String name, String text, int[] ee) {
		Matcher d = DB_TYPE.matcher(text);
		Matcher j = JDBC.matcher(text);
		Dialect named = name.endsWith(".xml") ? null : d.find() ? Dialect.named(d.group(1)) : j.find() ? Dialect.named(j.group(1)) : null;
		if (named != null) {
			dialect = named;
		}
		if (name.equals("web.xml") && text.matches("(?s).*<url-pattern>\\s*\\*\\.do\\s*<.*")) {
			urlSuffix = ".do";
		}
		mapperScan |= text.contains("MapperScannerConfigurer") || text.contains("mybatis-spring-boot-starter") || text.contains("mybatis:scan") || text.contains("MapperConfigurer");
		boolean build = name.equals("pom.xml") || name.endsWith(".gradle") || name.endsWith(".kts") || name.equals(".classpath");
		if (build) {
			validation |= text.contains("validation-api") || text.contains("spring-boot-starter-validation") || text.contains("hibernate-validator");
			jpa |= text.contains("data-jpa");
			junit5 |= text.contains("junit-jupiter") || text.contains("useJUnitPlatform") || text.matches("(?s).*spring-boot-starter-[\\w-]*test.*");
			junit4 |= text.matches("(?s).*(?:<artifactId>junit</artifactId>|junit:junit:|junit-4).*");
			if (egov.isEmpty()) {
				egov = text.contains("org.egovframe.rte") ? "org.egovframe.rte" : text.contains("egovframework.rte") ? "egovframework.rte" : "";
			}
			ee[0] += count(text, "<groupId>javax\\.(?:servlet|persistence|validation)|spring-boot-starter-parent</artifactId>\\s*<version>[12]\\.|org\\.springframework\\.boot'\\s+version\\s+'[12]\\.");
			ee[1] += count(text, "<groupId>jakarta\\.|spring-boot-starter-parent</artifactId>\\s*<version>[3-9]\\.|org\\.springframework\\.boot'\\s+version\\s+'[3-9]\\.");
		} else {
			view(text);
		}
	}

	private void view(String text) {
		Matcher m = VIEW_PREFIX.matcher(text);
		while (!viewPrefixFound && m.find()) {
			for (int i = 1; i <= m.groupCount(); i++) {
				if (m.group(i) != null && m.group(i).matches("/[\\w./-]*") && !m.group(i).contains("..")) {
					viewPrefix = m.group(i);
					viewPrefixFound = true;
				}
			}
		}
	}

	private static int count(String text, String regex) {
		return (int) Pattern.compile(regex).matcher(text).results().count();
	}

	private void folders() {
		if (!Files.isDirectory(root.resolve("src/main")) && Files.isDirectory(root.resolve("src"))) {
			// An old Eclipse web project keeps everything below src.
			javaDir = "src";
			resourceDir = "src";
			testDir = Files.isDirectory(root.resolve("test")) ? "test" : "src";
		}
	}

	private void mapperFolder(List<Path> files, List<String> types) {
		if (files.isEmpty()) {
			return;
		}
		List<String> folders = new ArrayList<>();
		int beside = 0;
		int perDatabase = 0;
		for (int i = 0; i < files.size(); i++) {
			String folder = relative(files.get(i).getParent());
			String type = types.get(i);
			folders.add(folder);
			beside += type.contains(".") && folder.endsWith("/" + type.substring(0, type.lastIndexOf('.')).replace('.', '/')) ? 1 : 0;
			Matcher m = Pattern.compile("_([A-Za-z0-9]+)\\.xml$").matcher(files.get(i).getFileName().toString());
			if (m.find() && Dialect.named(m.group(1)) != null) {
				perDatabase++;
			}
		}
		if (beside * 2 <= files.size()) {
			mapperDir = common(folders, "/", "/", resourceDir + "/mapper");
			if (Set.copyOf(folders).size() == 1) {
				mapperFlat = Set.copyOf(types).size() > 1 || mapperDir.matches("(?i).*(?:mappers?|sql|sqlmaps?|mybatis)");
				mapperDir = mapperFlat || mapperDir.indexOf('/') < 0 ? mapperDir : mapperDir.substring(0, mapperDir.lastIndexOf('/'));
			}
		}
		perDatabaseFiles = perDatabase * 2 > files.size();
	}

	/** The parts at the start that all of the names share. */
	private static String common(List<String> names, String split, String join, String none) {
		List<String> first = List.of(names.get(0).split(split));
		int n = first.size();
		for (String s : names) {
			List<String> p = List.of(s.split(split));
			int i = 0;
			while (i < Math.min(n, p.size()) && p.get(i).equals(first.get(i))) {
				i++;
			}
			n = i;
		}
		return n == 0 ? none : String.join(join, first.subList(0, n));
	}
}
