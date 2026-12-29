//! Sends one HTTP request, for trying out the project that is being worked on.
use crate::{Result, files};
use encoding_rs::Encoding;
use serde::{Deserialize, Serialize};
use std::{io::Read, time::{Duration, Instant}};
use ureq::{Agent, ResponseExt, config::Config, http, tls::{RootCerts, TlsConfig, TlsProvider}};
use ureq::unversioned::{resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver}, transport::{DefaultConnector, NextTimeout}};

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Request { pub method: String, pub url: String, pub headers: Vec<(String, String)>, pub body: String, pub follow: bool, pub seconds: u64 }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Response { pub status: u16, pub reason: String, pub headers: Vec<(String, String)>, pub body: String, pub size: usize, pub ms: u64, /** where it was sent on to; about the body: cut off, not text */ pub note: String }
/// Finds addresses as usual, but 127.0.0.1 before ::1. Windows tries a refused address for about two seconds, and most servers for trying out listen on the older one.
#[derive(Debug, Default)]
struct HereFirst(DefaultResolver);
impl Resolver for HereFirst {
    fn resolve(&self, uri: &http::Uri, config: &Config, timeout: NextTimeout) -> std::result::Result<ResolvedSocketAddrs, ureq::Error> {
        let mut all = self.0.resolve(uri, config, timeout)?;
        if all.iter().all(|a| a.ip().is_loopback()) { all.sort_by_key(|a| a.is_ipv6()) }
        Ok(all)
    }
}
const MAX: usize = 5 * 1024 * 1024;

pub fn send(r: &Request) -> Result<Response> {
    let url = r.url.trim();
    if !["http://", "https://"].iter().any(|s| url.get(..s.len()).is_some_and(|u| u.eq_ignore_ascii_case(s))) { return Err("주소는 http:// 나 https:// 로 시작해야 합니다.".into()) }
    // Letters outside ASCII, as in ?q=한글, are sent as UTF-8.
    let url: String = url.chars().map(|c| if c.is_ascii() && c != ' ' { c.to_string() } else { let mut b = [0; 4]; c.encode_utf8(&mut b).bytes().map(|b| format!("%{b:02X}")).collect() }).collect();
    let mut b = http::Request::builder().method(r.method.trim().to_uppercase().as_str()).uri(&url);
    for (k, v) in &r.headers { if !k.trim().is_empty() { b = b.header(k.trim(), http::HeaderValue::from_bytes(v.trim().as_bytes()).map_err(|_| format!("헤더 값을 쓸 수 없습니다: {k}"))?) } }
    let ask = b.body(r.body.clone()).map_err(|e| format!("요청의 주소나 헤더가 올바르지 않습니다. ({e})"))?;
    let config = Agent::config_builder().http_status_as_error(false).allow_non_standard_methods(true).max_redirects(if r.follow { 10 } else { 0 }).max_redirects_will_error(false).save_redirect_history(r.follow)
        .timeout_global(Some(Duration::from_secs(r.seconds.clamp(1, 600)))).tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build()).build();
    let agent = Agent::with_parts(config, DefaultConnector::default(), HereFirst::default());
    let t = Instant::now();
    let empty = r.body.is_empty();
    let got = if empty { let (p, _) = ask.into_parts(); agent.run(http::Request::from_parts(p, ())) } else { agent.run(ask) };
    let got = got.map_err(|e| explain(&e))?;
    let moved: Vec<String> = got.get_redirect_history().unwrap_or_default().iter().skip(1).map(|u| u.to_string()).collect();
    let (head, body) = got.into_parts();
    let mut bytes = Vec::new();
    body.into_reader().take(MAX as u64 + 1).read_to_end(&mut bytes).map_err(|e| format!("응답을 끝까지 받지 못했습니다. ({e})"))?;
    let ms = t.elapsed().as_millis() as u64;
    let mut note = String::new();
    if bytes.len() > MAX { bytes.truncate(MAX); note = "응답이 커서 5MB까지만 보여 줍니다.".into() }
    let kind = head.headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default().to_lowercase();
    let named = kind.split("charset=").nth(1).and_then(|c| Encoding::for_label(c.trim_matches(['"', ' ', ';']).split(';').next()?.trim().as_bytes()));
    let text = match named { Some(e) => Some(e.decode(&bytes).0.into_owned()), None => files::decode(&bytes).map(|d| d.text.into_owned()) };
    let text = text.unwrap_or_else(|| { note = format!("텍스트가 아닌 응답입니다. ({kind})"); String::new() });
    if !moved.is_empty() { note = [format!("이동한 주소: {}", moved.join(" → ")), note].into_iter().filter(|n| !n.is_empty()).collect::<Vec<_>>().join("   ") }
    Ok(Response { status: head.status.as_u16(), reason: head.status.canonical_reason().unwrap_or_default().into(), headers: head.headers.iter().map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect(), size: bytes.len(), body: text, ms, note })
}
fn explain(e: &ureq::Error) -> String {
    let said = e.to_string();
    let low = said.to_lowercase();
    if low.contains("timeout") || low.contains("timed out") { "정한 시간 안에 응답이 오지 않았습니다.".into() }
    else if low.contains("refused") || low.contains("10061") || matches!(e, ureq::Error::ConnectionFailed) { "연결하지 못했습니다. 서버가 켜져 있는지, 포트가 맞는지 확인하세요.".into() }
    else if matches!(e, ureq::Error::HostNotFound) { "서버 이름을 찾지 못했습니다. 주소를 확인하세요.".into() }
    else if low.contains("certificate") || low.contains("tls") { format!("보안 연결(HTTPS)을 맺지 못했습니다. 인증서를 확인하세요.\n{said}") }
    else { format!("요청을 보내지 못했습니다.\n{said}") }
}
