//! Everything Lane does without a window. No Tauri here, so all of it can be tested with `cargo test -p lane-core`.
pub mod agents;
pub mod blame;
pub mod files;
pub mod git;
pub mod http;
pub mod java;
pub mod lang;
pub mod perf;
pub mod route;
pub mod search;
pub mod setup;
pub mod svn;
pub mod term;
pub mod tomcat;
pub mod wire;

/// An error whose text is shown to the user as it is (Korean, says what to do next).
pub type Result<T> = std::result::Result<T, String>;
