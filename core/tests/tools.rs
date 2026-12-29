use lane_core::{java, wire::{News, Wire}};
use serde_json::{Value, json};
use std::{fs, path::Path, sync::mpsc, time::Duration};
use tempfile::tempdir;

/// Link check, names and code for a table, on the sample project (only read).
#[test]
fn tools_that_read_a_project() {
    let lane = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    unsafe { std::env::set_var("LANE_RUNTIME", lane.join("runtime")); }
    let board = lane.parent().unwrap().join("project/any4/board");
    let (tx, news) = mpsc::channel();
    let w = Wire::start(java::database().unwrap(), Box::new(move |n| { let _ = tx.send(n); })).unwrap();
    let ask = |method: &str, mut params: Value, root: &Path| {
        params["root"] = json!(root);
        w.send(json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string()).unwrap();
        let News::Message(m) = news.recv_timeout(Duration::from_secs(90)).unwrap() else { panic!("ended") };
        let m: Value = serde_json::from_str(&m).unwrap();
        if m["error"].is_object() { Err(m["error"]["message"].as_str().unwrap().to_string()) } else { Ok(m["result"].clone()) }
    };
    let found = lane_core::route::endpoints(&board).unwrap().into_iter().find(|e| e.url.contains("selectBoardList")).unwrap();
    let r = ask("check", json!({ "file": found.path, "line": found.line }), &board).unwrap();
    let rows = r["rows"].as_array().unwrap();
    assert!(rows.iter().any(|x| x["state"] == "OK" && x["mapper"]["line"].as_u64() > Some(1)), "{r}");
    let tables = ask("crudTables", json!({}), &board).unwrap();
    let t = tables.as_array().unwrap().iter().find(|t| t["origin"].as_str().unwrap().contains("ddl")).unwrap().clone();
    let mut p = ask("crudPlan", json!({ "table": t["name"], "origin": t["origin"] }), &board).unwrap();
    assert!(p["style"] == "EGOV" && p["encoding"] == "UTF-8" && !p["fields"].as_array().unwrap().is_empty(), "{p}");
    p["paging"] = json!(true); p["search"] = json!(true); p["entity"] = json!("Sample");
    let made = ask("crudMake", p.clone(), &board).unwrap();
    println!("{} {}", t["name"], made["problems"]);
    p["entity"] = json!("sample 1");
    assert!(ask("crudMake", p, &board).unwrap()["problems"][0].as_str().unwrap().contains("클래스 이름"));

    let d = tempdir().unwrap();
    let put = |f: &str, t: &str| { let p = d.path().join(f); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, t).unwrap() };
    put("src/main/java/a/Item.java", "package a;\npublic class Item {\n  private String title;\n  public String getTitle() { return title; }\n  public void setTitle(String t) { title = t; }\n}\n");
    put("src/main/java/a/ItemMapper.java", "package a;\npublic interface ItemMapper { Item find(int id); }\n");
    put("src/main/resources/m.xml", "<?xml version=\"1.0\"?>\r\n<mapper namespace=\"a.ItemMapper\">\r\n  <resultMap id=\"m\" type=\"a.Item\"><result property=\"title\" column=\"T\"/></resultMap>\r\n  <select id=\"find\" resultMap=\"m\">select T from ITEM</select>\r\n</mapper>\r\n");
    let r = ask("rename", json!({ "kind": "property", "owner": "a.Item", "old": "title", "now": "subject" }), d.path()).unwrap();
    let e = &r["edits"][0];
    assert_eq!((&e["from"]["line"], &e["to"]["col"], &e["text"]), (&json!(3), &json!(e["from"]["col"].as_u64().unwrap() + 5), &json!("subject")), "{r}");
    // The input fields of a form follow, whether its address is whole, goes on from the page or is left out.
    put("src/main/java/a/ItemController.java", "package a;\nimport org.springframework.stereotype.Controller;\nimport org.springframework.web.bind.annotation.*;\n@Controller\npublic class ItemController {\n  @GetMapping(\"/items/new\")\n  public String form() {\n    return \"itemForm\";\n  }\n  @PostMapping(\"/items/new\")\n  public String again(Item item) {\n    return \"itemForm\";\n  }\n  @PostMapping(\"/items\")\n  public String add(Item item) {\n    return \"redirect:/items\";\n  }\n}\n");
    for form in ["<form method=\"post\" action=\"items\">", "<form method=\"post\" action=\"../items\">", "<form method=\"post\" action=\"/items\">", "<form method=\"post\">", "<form method=\"post\" action=\"${ctx}/items\">"] {
        put("src/main/webapp/WEB-INF/views/itemForm.jsp", &format!("{form}\n  <input name=\"title\">\n</form>\n"));
        let r = ask("rename", json!({ "kind": "property", "owner": "a.Item", "old": "title", "now": "subject" }), d.path()).unwrap();
        assert!(r["edits"].as_array().unwrap().iter().any(|e| e["path"].as_str().is_some_and(|p| p.ends_with("itemForm.jsp")) || e.to_string().contains("itemForm.jsp")), "{form}: {r}");
    }
    let r = ask("rename", json!({ "kind": "method", "owner": "a.ItemMapper", "old": "find", "now": "load" }), d.path()).unwrap();
    assert_eq!(r["edits"].as_array().unwrap().len(), 1, "{r}");
    let r = ask("rename", json!({ "kind": "type", "owner": "a.Item", "old": "Item", "now": "Goods" }), d.path()).unwrap();
    assert!(r["edits"][0]["text"].as_str().unwrap().contains("Goods"), "{r}");
}
/// A file database of HSQLDB writes a moment later than it says "done"; ending its program at once lost rows.
#[test]
fn what_was_changed_is_there_after_the_connection_ended() {
    let lane = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    // LANE_RUNTIME_TEST: another build of lane-parts.jar than the one a running Lane holds.
    unsafe { std::env::set_var("LANE_RUNTIME", std::env::var_os("LANE_RUNTIME_TEST").map_or(lane.join("runtime"), Into::into)); }
    let jar = lane.parent().unwrap().join("home-proto/.m2/repository/org/hsqldb/hsqldb/2.7.4/hsqldb-2.7.4.jar");
    let d = tempdir().unwrap();
    let url = format!("jdbc:hsqldb:file:{}/shop", d.path().to_string_lossy().replace('\\', "/"));
    for n in 0..5 {
        let (tx, news) = mpsc::channel();
        let w = Wire::start(java::database().unwrap(), Box::new(move |n| { let _ = tx.send(n); })).unwrap();
        let ask = |method: &str, params: Value| {
            w.send(json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string()).unwrap();
            let News::Message(m) = news.recv_timeout(Duration::from_secs(60)).unwrap() else { panic!("ended") };
            let m: Value = serde_json::from_str(&m).unwrap();
            assert!(m["error"].is_null(), "{m}"); m["result"].clone()
        };
        let t = std::time::Instant::now();
        ask("connect", json!({ "jars": [jar], "url": url, "user": "SA", "password": "" }));
        assert!(t.elapsed() < Duration::from_secs(5), "waited for a lock that was left: {:?}", t.elapsed());
        if n == 0 { ask("run", json!({ "sql": "create table T (N int)", "max": 1 })); }
        let r = ask("run", json!({ "sql": "select count(*) from T", "max": 5 }));
        assert_eq!(r["rows"][0][0], json!(n.to_string()), "{r}");
        ask("run", json!({ "sql": "insert into T values (1)", "max": 1 }));
    }
    lane_core::wire::settle();
    assert!(!d.path().join("shop.lck").exists());
}
