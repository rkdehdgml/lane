//! Language servers for other languages than Java: used when the person has them on the PATH, never fetched.
use crate::{Result, files};
use std::{env, path::{Path, PathBuf}, process::Command};

/// Language, program, arguments; the first one found is used. Only these are ever started.
const SERVERS: &[(&str, &str, &[&str])] = &[
    ("python", "pyright-langserver", &["--stdio"]), ("python", "basedpyright-langserver", &["--stdio"]), ("python", "pylsp", &[]), ("script", "typescript-language-server", &["--stdio"]),
    ("c", "clangd", &["--background-index=false"]), ("go", "gopls", &[]), ("rust", "rust-analyzer", &[]), ("kotlin", "kotlin-lsp", &["--stdio"]), ("kotlin", "kotlin-language-server", &[]),
    ("csharp", "csharp-ls", &[]), ("php", "intelephense", &["--stdio"]), ("php", "phpactor", &["language-server"]), ("ruby", "ruby-lsp", &[]), ("ruby", "solargraph", &["stdio"]),
    ("lua", "lua-language-server", &[]), ("shell", "bash-language-server", &["start"]), ("html", "vscode-html-language-server", &["--stdio"]), ("css", "vscode-css-language-server", &["--stdio"]),
    ("json", "vscode-json-language-server", &["--stdio"]), ("yaml", "yaml-language-server", &["--stdio"]), ("dart", "dart", &["language-server"]), ("swift", "sourcekit-lsp", &[]), ("zig", "zls", &[]),
    ("haskell", "haskell-language-server-wrapper", &["--lsp"]), ("scala", "metals", &[]), ("elixir", "elixir-ls", &[]), ("svelte", "svelteserver", &["--stdio"]), ("terraform", "terraform-ls", &["serve"]), ("perl", "pls", &[]),
];
fn on_path(name: &str) -> Option<PathBuf> {
    // Only whole folders: "." and the like would run what lies in the opened project.
    env::split_paths(&env::var_os("PATH")?).filter(|d| d.is_absolute()).find_map(|d| ["exe", "cmd", "bat"].iter().map(|e| d.join(format!("{name}.{e}"))).find(|f| f.is_file()))
}
fn pick(kind: &str) -> Option<(&'static str, PathBuf, &'static [&'static str])> { SERVERS.iter().filter(|s| s.0 == kind).find_map(|s| on_path(s.1).map(|p| (s.1, p, s.2))) }
/// The name of the server that would be used, or "".
pub fn find(kind: &str) -> &'static str { pick(kind).map_or("", |p| p.0) }
pub fn server(kind: &str, root: &Path) -> Result<Command> {
    let (_, program, args) = pick(kind).ok_or("이 언어의 분석 서버가 PC에 없습니다.")?;
    let mut c = Command::new(program);
    c.args(args).current_dir(files::plain(root));
    Ok(c)
}
