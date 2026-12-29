use lane_core::route::{Endpoint, Step, endpoints, tables};
/// The steps that stand in a file; the tables have a test of their own.
fn steps(root: &Path, path: &Path, line: u32) -> Result<Vec<Step>, String> { Ok(lane_core::route::steps(root, path, line)?.into_iter().filter(|s| s.kind != "table").collect()) }
use std::{fs, path::{Path, PathBuf}, time::Instant};
use tempfile::TempDir;

fn put(root: &Path, rel: &str, text: impl AsRef<[u8]>) { let p = root.join(rel); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, text).unwrap() }
fn project(files: &[(&str, &str)]) -> TempDir { let d = TempDir::new().unwrap(); for (p, t) in files { put(d.path(), p, t) } d }
fn urls(root: &Path) -> Vec<String> { endpoints(root).unwrap().iter().map(|e| format!("{} {} {}", e.method, e.url, e.label).trim().to_string()).collect() }
/// The first line that contains `mark`.
fn line(root: &Path, rel: &str, mark: &str) -> u32 {
    let text = String::from_utf8_lossy(&fs::read(root.join(rel)).unwrap()).into_owned();
    text.lines().position(|l| l.contains(mark)).unwrap_or_else(|| panic!("no {mark} in {rel}")) as u32 + 1
}
fn show(s: &[Step]) -> String { s.iter().map(|s| format!("{}:{}", s.kind, s.label)).collect::<Vec<_>>().join(" > ") }
fn at(root: &Path, rel: &str, mark: &str) -> String { show(&steps(root, &root.join(rel), line(root, rel, mark)).unwrap()) }
fn controller(body: &str) -> String { format!("package a;\n@Controller\npublic class C {{\n{body}\n}}\n") }

const RESOLVER: &str = "<beans><bean class=\"org.springframework.web.servlet.view.InternalResourceViewResolver\">\n<property name=\"prefix\" value=\"/WEB-INF/views/\"/><property name=\"suffix\"><value>.jsp</value></property></bean></beans>";
const CHAIN: &str = "url:/boards/list > controller:BoardController.list > service:BoardServiceImpl.findBoards > mapper:BoardMapper.findBoards > sql:demo.BoardMapper.findBoards > view:list.jsp";

/// The project of the check of the Eclipse version.
fn boards() -> TempDir {
    project(&[
        ("src/demo/BoardController.java", "package demo;\n@Controller\n@RequestMapping(\"/boards\")\npublic class BoardController {\n private BoardService boardService;\n // @GetMapping(\"/no\")\n @GetMapping(\"/list\")\n @ResponseStatus(code = OK)\n public String list(@RequestParam(\"p\") int p) { String s = \"}\"; boardService.findBoards(p); return \"board/list\"; }\n @PostMapping\n public String add() { return \"redirect:/boards/list\"; }\n}\n"),
        ("src/demo/BoardService.java", "package demo;\npublic interface BoardService { java.util.List<Board> findBoards(int p); }\n"),
        ("src/demo/BoardServiceImpl.java", "package demo;\npublic class BoardServiceImpl implements BoardService {\n private BoardMapper boardMapper;\n public List<Board> findBoards(int p) { return boardMapper.findBoards(p); }\n}\n"),
        ("src/demo/BoardMapper.java", "package demo;\npublic interface BoardMapper { List<Board> findBoards(int p); }\n"),
        ("res/BoardMapper.xml", "<mapper namespace=\"demo.BoardMapper\">\n<select id=\"findBoardsOld\">select 1 from OLD</select>\n<select id=\"findBoards\">\nselect * from BOARD</select></mapper>"),
        ("res/servlet.xml", RESOLVER),
        ("web/WEB-INF/views/board/list.jsp", "x"),
        ("target/classes/BoardMapper.xml", "<mapper namespace=\"demo.BoardMapper\"><select id=\"findBoards\">select * from STALE</select></mapper>"),
        ("bin/demo/Copy.java", "@Controller class Copy { @GetMapping(\"/copy\") void x() {} }"),
        ("src/demo/Plain.java", "package demo;\nclass Plain { @GetMapping(\"/plain\") void list() {} }\n"),
        ("src/demo/Broken.java", "@Controller\nclass Broken { @GetMapping(\"/x\") public String x( {\n"),
    ])
}

#[test]
fn whole_chain_from_every_place() {
    let d = boards();
    let r = d.path();
    assert_eq!(urls(r), ["POST /boards BoardController.add", "GET /boards/list BoardController.list"]);
    assert_eq!(at(r, "src/demo/BoardController.java", "return \"board"), CHAIN);
    assert_eq!(at(r, "src/demo/BoardController.java", "@GetMapping(\"/list"), CHAIN);
    assert_eq!(at(r, "src/demo/BoardServiceImpl.java", "boardMapper.find"), CHAIN);
    assert_eq!(at(r, "src/demo/BoardService.java", "findBoards"), CHAIN);
    assert_eq!(at(r, "src/demo/BoardMapper.java", "findBoards"), CHAIN);
    assert_eq!(at(r, "res/BoardMapper.xml", "from BOARD"), CHAIN);
    assert_eq!(at(r, "web/WEB-INF/views/board/list.jsp", "x"), CHAIN);
    assert_eq!(at(r, "src/demo/BoardController.java", "redirect"), "url:/boards > controller:BoardController.add");
    for (file, mark) in [("res/BoardMapper.xml", "from OLD"), ("res/servlet.xml", "bean"), ("src/demo/Plain.java", "list"), ("src/demo/Broken.java", "x("), ("src/demo/BoardController.java", "private BoardService")] {
        assert_eq!(at(r, file, mark), "", "{file} {mark}");
    }
    let s = steps(r, &r.join("res/BoardMapper.xml"), 4).unwrap();
    let places: Vec<(PathBuf, u32)> = s.iter().map(|s| (PathBuf::from(&s.path).strip_prefix(r).unwrap().to_path_buf(), s.line)).collect();
    let want = [("src/demo/BoardController.java", 7), ("src/demo/BoardController.java", 9), ("src/demo/BoardServiceImpl.java", 4), ("src/demo/BoardMapper.java", 2), ("res/BoardMapper.xml", 3), ("web/WEB-INF/views/board/list.jsp", 1)];
    assert_eq!(places, want.map(|(p, l)| (PathBuf::from(p), l)));
}

#[test]
fn places_that_belong_to_nothing() {
    let d = boards();
    let r = d.path();
    for (p, l) in [(r.join("no/such.java"), 1), (r.join("src/demo/BoardController.java"), 0), (r.join("src/demo/BoardController.java"), 9999), (r.to_path_buf(), 1), (PathBuf::from("/elsewhere/X.java"), 3), (PathBuf::new(), 1)] {
        assert_eq!(steps(r, &p, l).unwrap(), [], "{p:?}");
    }
    assert!(endpoints(&r.join("missing")).unwrap_err().contains("프로젝트 폴더를 읽을 수 없습니다"));
    let empty = TempDir::new().unwrap();
    assert_eq!(endpoints(empty.path()).unwrap(), []);
}

#[test]
#[cfg(windows)]
fn windows_paths_in_any_form() {
    let d = boards();
    let full = d.path().join("src/demo/BoardServiceImpl.java").to_string_lossy().into_owned();
    for p in [full.replace('\\', "/"), full.replace('/', "\\"), full.to_uppercase(), format!("\\\\?\\{}", full.replace('/', "\\"))] { assert_eq!(show(&steps(d.path(), Path::new(&p), 4).unwrap()), CHAIN, "{p}") }
}

#[test]
fn mapping_forms() {
    let d = project(&[("src/C.java", r#"package a;
import org.springframework.web.bind.annotation.*;
@Controller
@RequestMapping(value = {"/a", "b/"}, method = RequestMethod.GET)
public class C {
  private static final String BASE = "/const", FULL = BASE + "/full.do";
  static final class Url { static final String X = "/nested"; }
  /* @GetMapping("/comment") */
  String text = "@GetMapping(\"/string\") public void no() {}";
  String block = """
    @GetMapping("/block") public void no() { "}"
    """;
  char quote = '"', brace = '{';
  @RequestMapping({"/one", "two"}) public void many() {}
  @RequestMapping(path = FULL, method = {RequestMethod.POST, GET}, produces = "text/plain;charset=UTF-8") public void constant() {}
  @org.springframework.web.bind.annotation.PutMapping(value = "/x" + "/y/{id:[a-z]{2}}") @Secured({"A(", "B"}) public <T extends Foo<?>> java.util.Map<String, List<T>> generic(@PathVariable("id") Map<String, int[]> a, String... b) throws Exception, java.io.IOException { return null; }
  @DeleteMapping(Url.X) void nested() {}
  @PatchMapping(OTHER + "/x") void unknown() {}
  @RequestMapping("/lambda") public @ResponseBody String lambda() { run(() -> { if (a < b) { } }); new Thread() { public void run() { } }.start(); return ""; }
  @RequestMapping void none() {}
}
"#), ("src/R.java", "@RestController class R { @GetMapping void root() {} @GetMapping(\"star\") void s() {} }\n@Controller @RequestMapping(\"/w/*\") class W { @GetMapping(\"/in\") void i() {} }\nabstract class Base { @GetMapping(\"/base\") void b() {} }")]);
    let mut want = Vec::new();
    for b in ["/a", "/b"] {
        for (u, v, m) in [("/one", "GET", "many"), ("/two", "GET", "many"), ("/const/full.do", "GET", "constant"), ("/const/full.do", "POST", "constant"), ("/x/y/{id:[a-z]{2}}", "GET", "generic"), ("/x/y/{id:[a-z]{2}}", "PUT", "generic"),
            ("/nested", "DELETE", "nested"), ("/nested", "GET", "nested"), ("/lambda", "GET", "lambda")] { want.push((format!("{b}{u}"), v, format!("C.{m}"))) }
    }
    want.extend([("/a".into(), "GET", "C.none".into()), ("/b/".into(), "GET", "C.none".into()), ("/".into(), "GET", "R.root".into()), ("/star".into(), "GET", "R.s".into()), ("/w/in".into(), "GET", "W.i".into())]);
    want.sort();
    let got: Vec<(String, String, String)> = endpoints(d.path()).unwrap().into_iter().map(|e| (e.url, e.method, e.label)).collect();
    assert_eq!(got, want.into_iter().map(|(u, v, l)| (u, v.to_string(), l)).collect::<Vec<_>>());
}

#[test]
fn constants_of_other_classes() {
    let d = project(&[
        ("src/a/C.java", "package a;\nimport b.Urls;\nimport static x.Y.Z;\n@Controller class C extends Base { @GetMapping(Urls.LIST) void a() {} @GetMapping(ROOT + \"/r\") void b() {} @GetMapping(Z) void c() {} @GetMapping(LOOP) void d() {} static final String LOOP = LOOP2, LOOP2 = LOOP; }"),
        ("src/a/Base.java", "package a;\nclass Base { protected static final String ROOT = \"/root\"; }"),
        ("src/b/Urls.java", "package b;\npublic interface Urls { String LIST = \"/list\"; }"),
    ]);
    assert_eq!(urls(d.path()), ["GET /list C.a", "GET /root/r C.b"]);
}

#[test]
fn injection_and_implementations() {
    let service = |n: &str, bean: &str| format!("package a;\n@Service(\"{bean}\")\npublic class {n} implements S {{\n @Resource DAO dao;\n public void go(int a) {{ dao.{n}(); }}\n}}\n");
    let d = project(&[
        ("src/a/S.java", "package a;\npublic interface S { void go(int a); }"),
        ("src/a/One.java", &service("One", "one")), ("src/a/Two.java", &service("Two", "two")), ("src/a/Three.java", &service("Three", "x")),
        ("src/a/DAO.java", "package a;\n@Repository class DAO extends EgovAbstractDAO { void One() { insert(\"q.one\"); } void Two() { delete(\"q.two\"); } void Three() { list(\"q.three\", null); } }"),
        ("res/q.xml", "<!DOCTYPE sqlMap PUBLIC \"-//ibatis\" \"x\">\n<sqlMap namespace=\"q\"><!-- <insert id=\"one\"/> -->\n<insert id=\"one\"><![CDATA[ </insert> a < 1 ]]></insert>\n<delete id=\"two\"/>\n<select id=\"three\"/></sqlMap>"),
        ("res/beans.xml", "<beans><bean id=\"third\" class=\"a.Three\"/></beans>"),
        ("src/a/ByResource.java", "package a;\n@Controller class ByResource { @Resource(name = \"two\") private S s; @GetMapping(\"/1\") void x() { s.go(1); } }"),
        ("src/a/ByQualifier.java", "package a;\n@Controller class ByQualifier { @Autowired @Qualifier(\"one\") S s; @GetMapping(\"/2\") void x() { this.s.go(1); } }"),
        ("src/a/ByLombok.java", "package a;\n@RequiredArgsConstructor @Controller class ByLombok { private final S two; @GetMapping(\"/3\") void x() { two.go(1); } }"),
        ("src/a/ByConstructor.java", "package a;\n@Controller class ByConstructor { private final S s; @Autowired ByConstructor(@Qualifier(\"one\") S s) { this.s = s; }\n@GetMapping(\"/4\") void x() { s.go(1); } }"),
        ("src/a/ByXml.java", "package a;\n@Controller class ByXml { S s; @Resource(name=\"third\") public void setS(S s) { this.s = s; }\n@GetMapping(\"/5\") void x() { s.go(1); } }"),
        ("src/a/Open.java", "package a;\n@Controller class Open { @Autowired S s; @GetMapping(\"/6\") void x() { s.go(1); } }"),
        ("src/a/Shadow.java", "package a;\n@Controller class Shadow { @Resource(name=\"one\") S s; @GetMapping(\"/7\") void x(Other s) { s.go(1); } }"),
    ]);
    let r = d.path();
    let chain = |n: &str, u: &str, class: &str, id: &str| format!("url:/{u} > controller:{n}.x > service:{class}.go > mapper:DAO.{class} > sql:q.{id}");
    for (n, u, class, id) in [("ByResource", "1", "Two", "two"), ("ByQualifier", "2", "One", "one"), ("ByLombok", "3", "Two", "two"), ("ByConstructor", "4", "One", "one"), ("ByXml", "5", "Three", "three")] {
        assert_eq!(at(r, &format!("src/a/{n}.java"), "GetMapping"), chain(n, u, class, id));
    }
    // Nothing tells which one: the chain ends at the interface.
    assert_eq!(at(r, "src/a/Open.java", "GetMapping"), "url:/6 > controller:Open.x");
    assert_eq!(at(r, "src/a/Shadow.java", "GetMapping"), "url:/7 > controller:Shadow.x");
    // Two requests are as near: the first by URL.
    assert_eq!(at(r, "res/q.xml", "</insert>"), chain("ByQualifier", "2", "One", "one"));
    assert_eq!(at(r, "res/q.xml", "\"three\""), chain("ByXml", "5", "Three", "three"));
}

#[test]
fn dao_styles() {
    let d = project(&[
        ("src/a/C.java", "package a;\n@Controller class C { @Autowired FooService fooService;\n@GetMapping(\"/a\") void a() { fooService.a(); }\n@GetMapping(\"/b\") void b() { fooService.b(); }\n@GetMapping(\"/c\") void c() { fooService.c(); }\n@GetMapping(\"/d\") void d() { fooService.d(); }\n@GetMapping(\"/e\") void e() { fooService.e(); }\n@GetMapping(\"/f\") void f() { fooService.f(); }\n}"),
        ("src/a/FooService.java", "package a;\n@Service class FooService { @Resource CommonDao commonDao; @Autowired FooDAO fooDAO; @Autowired AnnoMapper annoMapper;\nvoid a() { commonDao.selectList(\"foo.a\", new HashMap<String, Object>()); }\nvoid b() { fooDAO.b(); }\nvoid c() { helper(); }\nprivate void helper() { fooDAO.c(); }\nvoid d() { annoMapper.d(); }\nvoid e() { fooDAO.e(); }\nvoid f() { fooDAO.f(); }\n}"),
        ("src/a/CommonDao.java", "package a;\n@Repository class CommonDao { @Autowired SqlSessionTemplate sqlSession;\nList selectList(String id, Object p) { return sqlSession.selectList(id, p); } }"),
        ("src/a/MyBase.java", "package a;\nabstract class MyBase extends SqlSessionDaoSupport { static final String NS = \"foo.\"; }"),
        ("src/a/FooDAO.java", "package a;\n@Component class FooDAO extends MyBase { @Autowired SqlSession session;\nvoid b() { getSqlSession().selectOne(NS + \"b\"); }\nvoid c() { session.update(\"foo.c\"); }\nvoid e() { selectOne(\"only\"); }\nvoid f() { selectOne(\"twice\"); }\n}"),
        ("src/a/AnnoMapper.java", "package a;\n@Mapper interface AnnoMapper {\n@Select(\"select 1\")\nint d(); }"),
        ("res/foo.xml", "<mapper namespace='foo'>\n<select id='a'/>\n<select id='b'/>\n<update id='c'/>\n<select id='only'/>\n<select id='twice'/></mapper>"),
        ("res/bar.xml", "<mapper namespace='bar'>\n<select id='twice'/></mapper>"),
    ]);
    let r = d.path();
    let get = |m: &str| at(r, "src/a/C.java", &format!("\"/{m}\""));
    assert_eq!(get("a"), "url:/a > controller:C.a > service:FooService.a > mapper:CommonDao.selectList > sql:foo.a");
    assert_eq!(get("b"), "url:/b > controller:C.b > service:FooService.b > mapper:FooDAO.b > sql:foo.b");
    assert_eq!(get("c"), "url:/c > controller:C.c > service:FooService.c > mapper:FooDAO.c > sql:foo.c");
    assert_eq!(get("d"), "url:/d > controller:C.d > service:FooService.d > mapper:AnnoMapper.d > sql:AnnoMapper.d");
    assert_eq!(get("e"), "url:/e > controller:C.e > service:FooService.e > mapper:FooDAO.e > sql:foo.only");
    // The id is in two namespaces, so the statement is not told.
    assert_eq!(get("f"), "url:/f > controller:C.f > service:FooService.f > mapper:FooDAO.f");
    assert_eq!(at(r, "src/a/FooService.java", "fooDAO.c()"), get("c"));
    assert_eq!(at(r, "res/foo.xml", "id='a'"), get("a"));
}

#[test]
fn views() {
    let pages = ["a", "b", "dir/c", "guard", "auto/page"].map(|p| (format!("src/main/webapp/WEB-INF/jsp/{p}.jsp"), "p".to_string()));
    let body = r#"  static final String VIEW = "dir/c";
  @GetMapping("/plain") String plain() { if (x) return "guard"; return "a"; }
  @GetMapping("/mav") ModelAndView mav() { ModelAndView mav = new ModelAndView(); mav.setViewName("b"); return mav; }
  @GetMapping("/new") ModelAndView make() { return new ModelAndView("b", "k", v); }
  @GetMapping("/const") String constant() { return VIEW; }
  @GetMapping("/slash") String slash() { return "/dir/c"; }
  @GetMapping("/sum") String sum() { return "dir/" + "c"; }
  @GetMapping("/either") String either() { return ok ? "guard" : "b"; }
  @GetMapping("/local") String local() { String v = "guard"; if (x) { v = "a"; } return v; }
  @GetMapping("/param") String param(String v) { if (v == null) v = "a"; return v; }
  @GetMapping("/value") String value() { String v = "a"; if (x) v = "forward:/b"; return v; }
  @GetMapping("/redirect") String redirect() { if (x) return "guard"; return "redirect:/plain"; }
  @GetMapping("/forward") String forward() { return "forward:/plain?" + id; }
  @GetMapping("/tiles") String tiles() { if (x) return "guard"; return "board.list.tiles"; }
  @GetMapping("/dynamic") String dynamic(String v) { if (x) return "guard"; return "dir/" + v; }
  @GetMapping("/body") @ResponseBody String body() { return "a"; }
  @GetMapping("/auto/page.do") void auto(ModelMap m) { }
  @GetMapping("/auto/page.xls") void excel(HttpServletResponse response) { }
  @GetMapping("/part") String part() { return "c"; }"#;
    let c = controller(body);
    let mut files: Vec<(&str, &str)> = pages.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
    files.push(("src/main/java/a/C.java", &c));
    let d = project(&files);
    let view = |url: &str| steps(d.path(), &d.path().join("src/main/java/a/C.java"), line(d.path(), "src/main/java/a/C.java", &format!("\"{url}\""))).unwrap().into_iter().find(|s| s.kind == "view").map_or("-".into(), |s| s.label);
    let want = [("/plain", "a.jsp"), ("/mav", "b.jsp"), ("/new", "b.jsp"), ("/const", "c.jsp"), ("/slash", "c.jsp"), ("/sum", "c.jsp"), ("/either", "b.jsp"), ("/local", "a.jsp"), ("/value", "a.jsp"), ("/param", "-"), ("/redirect", "-"), ("/forward", "-"),
        ("/tiles", "-"), ("/dynamic", "-"), ("/body", "-"), ("/auto/page.do", "page.jsp"), ("/auto/page.xls", "-"), ("/part", "-")];
    for (u, v) in want { assert_eq!(view(u), v, "{u}") }
    // Nobody ends with the guard except as one of two, so the first by URL that shows it is taken.
    assert_eq!(at(d.path(), "src/main/webapp/WEB-INF/jsp/guard.jsp", "p"), "url:/dynamic > controller:C.dynamic > view:guard.jsp");
    assert_eq!(at(d.path(), "src/main/webapp/WEB-INF/jsp/a.jsp", "p"), "url:/local > controller:C.local > view:a.jsp");
}

#[test]
fn view_resolver_places() {
    let c = controller("@GetMapping(\"/x\") String x() { return \"x\"; }");
    let java = "class Web { ViewResolver r() { InternalResourceViewResolver v = new InternalResourceViewResolver(); v.setPrefix(\"/p/\"); v.setSuffix(\".jsp\"); return v; } }";
    let commented = "<beans><!-- <bean class=\"x.InternalResourceViewResolver\" p:prefix=\"/wrong/\" p:suffix=\".jsp\"/> --><bean class=\"x.UrlBasedViewResolver\"\n p:prefix=\"/p/\" p:suffix=\".jsp\"/></beans>";
    for (file, text) in [("res/s.xml", commented), ("src/Web.java", java), ("res/application.properties", "spring.mvc.view.prefix=/p/\nspring.mvc.view.suffix = .jsp"), ("res/application.yml", "spring:\n  mvc:\n    view:\n      prefix: \"/p/\" # here\n      suffix: .jsp\n")] {
        let d = project(&[("src/C.java", &c), (file, text), ("web/p/x.jsp", ""), ("web/wrong/x.jsp", ""), ("web/WEB-INF/jsp/x.jsp", "")]);
        let s = steps(d.path(), &d.path().join("src/C.java"), 4).unwrap();
        assert!(s.last().unwrap().path.replace('\\', "/").ends_with("web/p/x.jsp"), "{file}: {s:?}");
    }
}

#[test]
fn statement_file_of_the_database_in_use() {
    let xml = |t: &str| format!("<mapper namespace=\"D\">\n<select id=\"s\">select {t}</select></mapper>");
    let d = project(&[
        ("src/C.java", &controller("@Resource D d;\n@GetMapping(\"/x\") void x() { d.s(); }")), ("src/D.java", "package a;\nclass D extends EgovAbstractMapper { void s() { selectOne(\"D.s\"); } }"),
        ("res/m_SQL_altibase.xml", &xml("1")), ("res/m_SQL_oracle.xml", &xml("2")), ("res/m_SQL_tibero.xml", &xml("3")), ("res/globals.properties", "#Globals.DbType = tibero\nGlobals.DbType = oracle\n"),
    ]);
    let file = |rel: &str, mark: &str| { let s = steps(d.path(), &d.path().join(rel), line(d.path(), rel, mark)).unwrap(); Path::new(&s.last().unwrap().path).file_name().unwrap().to_string_lossy().into_owned() };
    assert_eq!(file("src/C.java", "\"/x\""), "m_SQL_oracle.xml");
    assert_eq!(file("res/m_SQL_tibero.xml", "select 3"), "m_SQL_tibero.xml");
}

#[test]
fn choice_between_requests_and_calls() {
    let d = project(&[
        ("src/a/C.java", "package a;\n@Controller class BoardController { @Resource CodeService codeService; @Resource BoardService boardService;\n@GetMapping(\"/a\") void deleteBoard() { boardService.selectBoard(); boardService.deleteBoard(); }\n@GetMapping(\"/b\") void selectBoardView() { boardService.selectBoard(); }\n@GetMapping(\"/c\") void list() { codeService.codes(); boardService.getList(); }\n}"),
        ("src/a/BoardService.java", "package a;\nclass BoardService { M m;\nvoid selectBoard() { m.selectBoard(); }\nvoid deleteBoard() { m.countBoard(); m.deleteBoard(); }\nvoid getList() { m.getList(); } }"),
        ("src/a/CodeService.java", "package a;\nclass CodeService { M m; void codes() { m.codes(); } }"),
        ("src/a/M.java", "package a;\n@Mapper interface M { void selectBoard();\nvoid deleteBoard();\nvoid countBoard();\nvoid getList();\nvoid codes(); }"),
        ("res/m.xml", "<mapper namespace=\"a.M\">\n<select id=\"selectBoard\"/>\n<delete id=\"deleteBoard\"/>\n<select id=\"countBoard\"/>\n<select id=\"getList\"/>\n<select id=\"codes\"/></mapper>"),
    ]);
    let end = |f: &str, m: &str| { let s = at(d.path(), f, m); (s.split(" > ").next().unwrap().to_string(), s.rsplit(':').next().unwrap().to_string()) };
    let is = |u: &str, s: &str| (format!("url:/{u}"), format!("a.M.{s}"));
    assert_eq!(end("src/a/C.java", "\"/a\""), is("a", "deleteBoard"));
    // Nothing begins alike: the class named like the controller decides.
    assert_eq!(end("src/a/C.java", "\"/c\""), is("c", "getList"));
    assert_eq!(end("res/m.xml", "selectBoard"), is("b", "selectBoard"));
    assert_eq!(end("res/m.xml", "countBoard"), is("a", "countBoard"));
    assert_eq!(end("res/m.xml", "codes"), is("c", "codes"));
    assert_eq!(end("src/a/CodeService.java", "codes"), is("c", "codes"));
}

#[test]
fn calls_in_circles_end() {
    let d = project(&[("src/C.java", &controller("AService a;\n@GetMapping(\"/x\") void x() { a.x(); }")), ("src/A.java", "package a;\nclass AService extends BService { BService b; void x() { b.x(); x(); } }"), ("src/B.java", "package a;\nclass BService extends AService { AService a; void x() { a.x(); } }")]);
    assert!(at(d.path(), "src/C.java", "\"/x\"").starts_with("url:/x > controller:C.x > service:"));
    assert!(at(d.path(), "src/B.java", "void x").starts_with("url:/x > controller:C.x > service:"));
}

#[test]
fn changes_on_disk_are_seen() {
    let d = boards();
    let r = d.path();
    assert_eq!(at(r, "src/demo/BoardServiceImpl.java", "boardMapper.find"), CHAIN);
    put(r, "src/demo/BoardMapper.java", "package demo;\n\n\npublic interface BoardMapper { List<Board> findBoards(int p); }\n");
    assert_eq!(steps(r, &r.join("src/demo/BoardMapper.java"), 4).unwrap()[3].line, 4);
    fs::remove_file(r.join("web/WEB-INF/views/board/list.jsp")).unwrap();
    assert_eq!(at(r, "src/demo/BoardMapper.java", "findBoards"), CHAIN.strip_suffix(" > view:list.jsp").unwrap());
    put(r, "src/demo/New.java", "@Controller class New { @GetMapping(\"/new\") void x() {} }");
    assert_eq!(urls(r).len(), 3);
    // More projects than are kept in memory.
    let others: Vec<TempDir> = (0..5).map(|_| boards()).collect();
    for o in others.iter().chain(&others) { assert_eq!(urls(o.path()).len(), 2) }
    assert_eq!(urls(r).len(), 3);
}

#[test]
fn korean_in_cp949_and_utf8() {
    let d = boards();
    let source = "package a;\n// 게시판\n@Controller\nclass 게시판Controller {\n /** 목록 */\n @GetMapping(\"/게시판/목록.do\") String 목록() { return \"\"; }\n}\n";
    put(d.path(), "src/K.java", encoding_rs::EUC_KR.encode(source).0);
    put(d.path(), "src/U.java", format!("\u{feff}{}", source.replace("/게시판", "/유")));
    let u = urls(d.path());
    assert!(u.contains(&"GET /게시판/목록.do 게시판Controller.목록".to_string()) && u.contains(&"GET /유/목록.do 게시판Controller.목록".to_string()), "{u:?}");
    assert_eq!(endpoints(d.path()).unwrap().iter().find(|e| e.url.starts_with("/게")).unwrap().line, 6);
}

#[test]
fn many_threads_at_once() {
    let d = boards();
    std::thread::scope(|s| for _ in 0..8 { s.spawn(|| for _ in 0..20 { assert_eq!(at(d.path(), "src/demo/BoardMapper.java", "findBoards"), CHAIN); assert_eq!(urls(d.path()).len(), 2) }); });
}

fn sample() -> Option<PathBuf> {
    let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../project/any4/board");
    if p.is_dir() { Some(p) } else { eprintln!("SKIPPED: no sample project at {}", p.display()); None }
}
fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).unwrap().flatten() { let p = e.path(); if p.is_dir() { files(&p, out) } else { out.push(p) } }
}

/// Reads every place of a project whose files were cut or damaged; only the absence of a panic counts.
fn survive(name: &str, text: &[u8]) {
    let d = TempDir::new().unwrap();
    put(d.path(), name, text);
    endpoints(d.path()).unwrap();
    for l in [1, 5, 50] { steps(d.path(), &d.path().join(name), l).unwrap(); }
}

#[test]
fn broken_sources_never_panic() {
    let tricky = ["", "@", "@(", "\"", "'", "\\", "\"\\", "'\\", "\"\"\"", "\"\"\"\\", "/", "/*", "/**", "//", "class", "class A", "class A {", "class A extends", "class A<", "record R(", "enum E { A(", "enum E { A; ", "package", "import", "import a.", "import static",
        "@Controller class A { @RequestMapping(", "@Controller class A { @RequestMapping(value", "@Controller class A { @RequestMapping(value=", "@Controller class A { @RequestMapping({", "@Controller class A { @GetMapping(\"/x\") String", "@Controller class A { @GetMapping(\"/x\") String x(",
        "@Controller class A { @GetMapping(\"/x\") String x() { return", "@Controller class A { @GetMapping(\"/x\") String x() { return a ?", "@Controller class A { @GetMapping(\"/x\") String x() { return a ? : ; } }", "@Controller class A { @GetMapping(\"/x\") String x() { new ModelAndView(", "@Controller class A { @GetMapping(\"/x\") String x() { ::a(); .b(); a.::b; } }",
        "@Controller class A { @GetMapping(x = ) void a() {} @GetMapping(,) void b() {} @GetMapping(+) void c() {} @GetMapping(\"a\"+) void d() {} }", "}}}}))))]]]]", "class A { } } } void x() { ( [ } ) ] {", "class 가 { String 나 = \"\\", "class A { String s = \"\\u00\"; String t = \"\\uuuuzzzz\"; }",
        "<", "<!", "<!--", "<![CDATA[", "<a", "<mapper", "<mapper namespace", "<mapper namespace=", "<mapper namespace=\"", "<mapper><select id=\"x", "<mapper></select></select><select id=''>", "<sqlMap></", "<beans><bean class=\"ViewResolver\"", "</bean></bean><bean><property name=\"prefix\"><value>", "<가 나=\"", "=\n:\n a\n=b\n\u{3000}x=1\n"];
    for t in tricky { for n in ["A.java", "a.xml", "a.properties", "a.yml"] { survive(n, t.as_bytes()) } }
    // Deep nesting must not use up the stack of a worker thread.
    for (open, close) in [("[{(", ""), ("class A {", "}"), ("(", ")"), ("a ? ", ": b"), ("{", "}"), ("List<", ">"), ("@A(", ")")] {
        survive("A.java", format!("@Controller class C {{ @GetMapping(\"/x\") String x() {{ return {}{}; }} }}", open.repeat(20_000), close.repeat(20_000)).as_bytes());
        survive("A.java", open.repeat(20_000).as_bytes());
    }
    survive("a.xml", format!("<beans>{}", "<bean class='AViewResolver'>".repeat(20_000)).as_bytes());
    let Some(root) = sample() else { return };
    let mut all = Vec::new();
    files(&root.join("src/main"), &mut all);
    let (mut cuts, mut used) = (0, 0);
    // One project holds the same file cut at many places, so that a run stays short.
    for f in all.iter().filter(|f| { let n = f.to_string_lossy(); n.ends_with("Controller.java") || n.ends_with("ServiceImpl.java") || n.ends_with("DAO.java") || n.ends_with("hsql.xml") || n.ends_with("servlet.xml") || n.ends_with("globals.properties") }) {
        let bytes = fs::read(f).unwrap();
        let d = TempDir::new().unwrap();
        let ext = f.extension().unwrap().to_string_lossy().into_owned();
        for i in 0..60 {
            // Bytes, not characters: a cut inside a Korean letter also makes the reader fall back to CP949.
            let at = bytes.len() * i / 60 + i % 7;
            let cut = &bytes[..at.min(bytes.len())];
            put(d.path(), &format!("head{i}.{ext}"), cut);
            put(d.path(), &format!("hole{i}.{ext}"), [cut, &bytes[(at + 40).min(bytes.len())..]].concat());
            cuts += 2;
        }
        endpoints(d.path()).unwrap();
        // One line each, as every question looks at all files again.
        for i in (0..60).step_by(5) { steps(d.path(), &d.path().join(format!("{}{i}.{ext}", if i % 2 == 0 { "head" } else { "hole" })), i * 7 + 1).unwrap(); }
        used += 1;
    }
    println!("{cuts} damaged versions of {used} files");
    assert!(used > 20);
}

#[test]
fn half_typed_method_does_not_hide_the_next() {
    let d = project(&[("src/C.java", &controller("@GetMapping(\"/a\") public String a(int x)\n@GetMapping(\"/b\") public String b() { return \"b\"; }\nprivate String\n@GetMapping(\"/c\") public String c() { foo(; }\n@GetMapping(\"/d\") public String d() { return \"d\"; }"))]);
    let u = urls(d.path());
    for m in ["b", "c", "d"] { assert!(u.iter().any(|x| x.ends_with(&format!("C.{m}"))), "{m}: {u:?}") }
}

const BBS: &str = "src/main/java/egovframework/let/cop/bbs/web/EgovBBSManageController.java";

#[test]
fn sample_project() {
    let Some(root) = sample() else { return };
    let all: Vec<Endpoint> = endpoints(&root).unwrap();
    // 58 annotations counted with grep; one of them takes GET and POST.
    assert_eq!(all.len(), 59);
    let mut last = "";
    for e in &all {
        assert!(last <= e.url.as_str());
        last = &e.url;
        let text = fs::read_to_string(&e.path).unwrap();
        let method = e.label.split('.').nth(1).unwrap();
        assert!(text.lines().nth(e.line as usize - 1).unwrap().contains(method), "{e:?}");
        assert!(text.contains(&format!("\"{}\"", e.url)), "{e:?}");
        let s = steps(&root, Path::new(&e.path), e.line).unwrap();
        assert_eq!((s[0].label.as_str(), s[1].label.as_str()), (e.url.as_str(), e.label.as_str()));
        for s in &s { assert!(Path::new(&s.path).is_file() && s.line > 0, "{s:?}") }
    }
    let board = "url:/cop/bbs/selectBoardList.do > controller:EgovBBSManageController.selectBoardArticles > service:EgovBBSManageServiceImpl.selectBoardArticles > mapper:BBSManageDAO.selectBoardArticleList > sql:BBSManageDAO.selectBoardArticleList > view:EgovNoticeList.jsp";
    assert_eq!(at(&root, BBS, "PaginationInfo paginationInfo"), board);
    assert_eq!(at(&root, BBS, "private EgovBBSManageService"), "");
    let s = steps(&root, &root.join(BBS), line(&root, BBS, "PaginationInfo paginationInfo")).unwrap();
    assert!(s[4].path.ends_with("EgovBoard_SQL_hsql.xml"), "{s:?}");
    assert!(at(&root, "src/main/java/egovframework/let/cop/bbs/service/impl/EgovBBSManageServiceImpl.java", "selectBoardArticleList(boardVO)").starts_with("url:/cop/bbs/"));
    assert_eq!(at(&root, "pom.xml", "<project"), "");
}

/// Prints every chain of the project in LANE_ROUTE (else the sample): for comparing with the sources by other means.
#[test]
#[ignore]
fn print_chains() {
    let root = std::env::var_os("LANE_ROUTE").map(PathBuf::from).or_else(sample).unwrap();
    for e in endpoints(&root).unwrap() {
        println!("## {}\t{}\t{}\t{}", e.method, e.url, e.label, e.line);
        for s in steps(&root, Path::new(&e.path), e.line).unwrap() { println!("{}\t{}\t{}\t{}", s.kind, s.label, Path::new(&s.path).strip_prefix(&root).unwrap().display().to_string().replace('\\', "/"), s.line) }
    }
}

/// cargo test --release --test route -- --ignored --nocapture timing
#[test]
#[ignore]
fn timing() {
    let Some(root) = sample() else { return };
    let t = Instant::now();
    let n = endpoints(&root).unwrap().len();
    println!("sample: endpoints cold {:?} ({n})", t.elapsed());
    let mean = |f: &dyn Fn()| { f(); let t = Instant::now(); for _ in 0..200 { f() } t.elapsed() / 200 };
    println!("sample: endpoints warm {:?}, steps warm {:?}", mean(&|| { endpoints(&root).unwrap(); }), mean(&|| { steps(&root, &root.join(BBS), 180).unwrap(); }));
    // The sample thirty times under other packages: about 3000 Java, 2200 XML and 1600 JSP files.
    let big = TempDir::new().unwrap();
    let mut all = Vec::new();
    files(&root.join("src/main"), &mut all);
    for f in all.iter().filter(|f| f.extension().is_some_and(|e| ["java", "xml", "jsp", "properties"].iter().any(|x| e == *x))) {
        let bytes = fs::read(f).unwrap();
        for i in 0..30 { put(big.path(), &format!("m{i}/{}", f.strip_prefix(&root).unwrap().display()), &bytes) }
    }
    let t = Instant::now();
    let n = endpoints(big.path()).unwrap().len();
    println!("30 times: endpoints cold {:?} ({n})", t.elapsed());
    println!("30 times: endpoints warm {:?}, steps warm {:?}", mean(&|| { endpoints(big.path()).unwrap(); }), mean(&|| { steps(big.path(), &big.path().join("m7").join(BBS), 180).unwrap(); }));
    let f = big.path().join("m7").join(BBS);
    fs::write(&f, [fs::read(&f).unwrap(), b"\n".to_vec()].concat()).unwrap();
    let t = Instant::now();
    steps(big.path(), &f, 180).unwrap();
    println!("30 times: steps after one file was saved {:?}", t.elapsed());
}

#[test]
fn tables_of_a_statement() {
    let xml = r#"<mapper><sql id="from"> FROM TB_BOARD a, TB_USER u </sql><select id="x">"#;
    let of = |s: &str| tables(s, xml).join(" ");
    assert_eq!(of("<select id=\"x\">SELECT a.ID, '-- FROM no' FROM BOARD a <where> a.N &lt; #{n} </where> ORDER BY 1"), "BOARD");
    assert_eq!(of("SELECT * <include refid=\"ns.from\"/> LEFT JOIN app.`tb_file` f ON f.a = a.b"), "TB_BOARD TB_USER tb_file");
    assert_eq!(of("INSERT INTO T_A (A, B) VALUES (#{a}, 1) ON DUPLICATE KEY UPDATE B = 2"), "T_A");
    assert_eq!(of("UPDATE \"T_B\" SET X = (SELECT MAX(X) FROM t_c) WHERE Y = EXTRACT(YEAR FROM REG_DT)"), "T_B t_c");
    assert_eq!(of("WITH RECURSIVE r AS (SELECT 1 FROM DUAL), q AS (SELECT * FROM T_Z) SELECT * FROM r, q, T_D FOR UPDATE"), "T_Z T_D");
    assert_eq!(of("DELETE FROM 게시판 WHERE 1 < 2 -- FROM b"), "게시판");
    assert_eq!(of("/* FROM x */ SELECT 1"), "");
}
#[test]
fn the_table_stands_before_the_page() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../project");
    let Some(root) = std::fs::read_dir(&root).ok().into_iter().flatten().flatten().map(|d| d.path()).find(|p| p.is_dir() && endpoints(p).is_ok_and(|e| e.iter().any(|e| lane_core::route::steps(p, Path::new(&e.path), e.line).is_ok_and(|s| s.iter().any(|s| s.kind == "table"))))) else { panic!("no project with a table") };
    for e in endpoints(&root).unwrap() {
        let s = lane_core::route::steps(&root, Path::new(&e.path), e.line).unwrap();
        println!("{} {:?}", e.url, s.iter().map(|s| format!("{}={}", s.kind, s.label)).collect::<Vec<_>>());
        if let (Some(t), Some(v)) = (s.iter().position(|s| s.kind == "table"), s.iter().position(|s| s.kind == "view")) { assert!(t < v) }
    }
}
