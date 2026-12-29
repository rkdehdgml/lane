use lane_core::{lang, wire::{News, Wire}};
use std::{fs, path::Path, sync::mpsc, time::Duration};
use tempfile::tempdir;

/// A program with the name of a server, found on the PATH, started with its arguments in the folder.
#[test]
fn finds_and_starts() {
    let (bin, root) = (tempdir().unwrap(), tempdir().unwrap());
    let old = std::env::var_os("PATH").unwrap();
    unsafe { std::env::set_var("PATH", std::env::join_paths([Path::new("."), &bin.path().join("none")]).unwrap()); }
    assert_eq!((lang::find("lua"), lang::find("no such")), ("", ""));
    assert!(lang::server("lua", root.path()).unwrap_err().contains("없습니다"));
    fs::write(bin.path().join("pylsp.cmd"), "@echo off\r\necho %CD% 1>&2\r\nexit /b 3\r\n").unwrap();
    let mut all = vec![bin.path().to_path_buf()]; all.extend(std::env::split_paths(&old));
    unsafe { std::env::set_var("PATH", std::env::join_paths(all).unwrap()); }
    assert_eq!(lang::find("python"), "pylsp");
    let (tx, rx) = mpsc::channel();
    let _w = Wire::start(lang::server("python", root.path()).unwrap(), Box::new(move |n| { let _ = tx.send(n); })).unwrap();
    let News::End(why) = rx.recv_timeout(Duration::from_secs(20)).unwrap() else { panic!() };
    assert!(why.contains(&*root.path().file_name().unwrap().to_string_lossy()), "{why}");
}
