// Signing in to a booking server from the desktop app.
//
// A hosted server's sign-in goes to the store's account service, a self-hosted one's to its /login. Instead of letting that happen in this window, the app
// opens the system browser at the server's /login?desktop=<port>.<challenge>. When the person has signed in there,
// the server sends a one-time code to this app's loopback address. The app swaps it, with the proof key only it
// knows, for a session token, keeps the token in the system keychain, and hands the session to its window.
// Next launch, the window's sign-in comes back from the keychain without opening the browser. With nothing saved, the
// start screen asks first: the browser only opens when the person presses Sign in.

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_opener::OpenerExt;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

use crate::menu_bar::{self, Ask};

/// Sent with each sign-in, so the server can turn away an app that is no longer safe to use.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Servers whose saved session was tried this run, so a stale one isn't tried in a loop.
static TRIED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// The set, even if a thread panicked while holding it: it's only a list of names.
fn tried() -> MutexGuard<'static, Option<HashSet<String>>> {
    TRIED.lock().unwrap_or_else(PoisonError::into_inner)
}

/// For every request the app itself makes. The system's own encryption has to be asked for by name: without it, https
/// fails. Redirects aren't followed, so a session never goes anywhere but the server it's for.
pub fn agent() -> ureq::Agent {
    let tls = TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build();
    ureq::Agent::config_builder().tls_config(tls).timeout_global(Some(Duration::from_secs(20))).max_redirects(0).build().into()
}

/// A session token as the server makes them: base64url, long enough to be random. Anything else is refused,
/// so nothing a server sends can be more than a token where the app uses one.
fn token_ok(t: &str) -> bool {
    (20..=128).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Whether a sign-in may go to this server: over https, or plain http to this computer only. Anywhere else, others on
/// the network could read the code and the session.
pub fn private(server: &Url) -> bool {
    match server.scheme() {
        "https" => true,
        "http" => matches!(server.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        _ => false,
    }
}

/// The booking server, when this navigation is its hand-off to the account service's sign-in page.
pub fn server_of_sign_in(url: &Url) -> Option<String> {
    if url.path() != "/authorize" {
        return None;
    }
    let mut client = false;
    let mut back = None;
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "client_id" => client = true,
            "redirect_uri" => back = Url::parse(&v).ok(),
            _ => {}
        }
    }
    let back = back?;
    (client && back.path() == "/auth/callback" && private(&back)).then(|| back.origin().ascii_serialization())
}

/// A self-hosted server's own sign-in page opening in this window. Most of its methods can't finish here (Google turns down
/// app windows, passkeys need the browser, an email link opens in the browser), so it goes to the system browser too.
/// Not after signing out (`out`), so the window doesn't send the person straight back, nor the browser's own `desktop` page.
pub fn server_of_login(url: &Url) -> Option<String> {
    let skip = url.query_pairs().any(|(k, _)| k == "out" || k == "desktop");
    (private(url) && url.path() == "/login" && !skip).then(|| url.origin().ascii_serialization())
}

/// The page a server shows once someone is signed out, there or on another computer. The app has its own.
pub fn is_signed_out(url: &Url) -> bool {
    private(url) && url.path() == "/login" && url.query_pairs().any(|(k, _)| k == "out")
}

/// Saved under the app's own bundle identifier, so each app in the store keeps its own sessions.
fn keychain(app: &AppHandle, server: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(&app.config().identifier, server).ok()
}

pub fn saved(app: &AppHandle, server: &str) -> Option<String> {
    #[cfg(target_os = "macos")]
    let token = mac::read(None, &app.config().identifier, server);
    #[cfg(not(target_os = "macos"))]
    let token = keychain(app, server)?.get_password().ok();
    token.filter(|t| token_ok(t))
}

fn remove(app: &AppHandle, server: &str) {
    #[cfg(target_os = "macos")]
    mac::delete(None, &app.config().identifier, server);
    #[cfg(not(target_os = "macos"))]
    if let Some(k) = keychain(app, server) {
        let _ = k.delete_credential();
    }
}

fn save(app: &AppHandle, server: &str, token: &str) -> Result<(), String> {
    // On a Mac, saving over an entry reads it first, which fails on one an older build made.
    #[cfg(target_os = "macos")]
    remove(app, server);
    keychain(app, server).ok_or("no keychain")?.set_password(token).map_err(|e| e.to_string())
}

/// Signing out removes the saved session too, and what the menu bar knew.
pub fn forget(app: &AppHandle, server: &str) {
    remove(app, server);
    menu_bar::tell(app, Ask::SignedOut(server.to_string()));
}

/// The server turned this session down. One saved since then, by signing in again, stays.
pub fn ended(app: &AppHandle, server: &str, token: &str) {
    if saved(app, server).is_none_or(|t| t == token) {
        forget(app, server);
    }
}

pub fn start(app: AppHandle, server: String) {
    std::thread::spawn(move || {
        let first_try = tried().get_or_insert_with(HashSet::new).insert(server.clone());
        if first_try {
            if let Some(token) = saved(&app, &server) {
                return resume(&app, &server, &token);
            }
        }
        // Tried before: the session ended while the app was open. Otherwise this is a first sign-in.
        crate::show_start(&app, if first_try { "sign-in" } else { "out" });
    });
}

/// Signs in to the server in the system browser, once the person has pressed Sign in.
pub fn in_browser(app: AppHandle, server: String) {
    std::thread::spawn(move || {
        if let Err(e) = sign_in(&app, &server) {
            eprintln!("desktop sign-in failed: {e}");
            say_failed(&app);
        }
    });
}

/// Says so on the start screen, if that's what shows. A server's page has nothing by this name.
fn say_failed(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval("window.signInFailed?.()");
    }
}

/// Why a code didn't sign anyone in.
enum Failed {
    TooOld,
    Other(String),
}

fn sign_in(app: &AppHandle, server: &str) -> Result<(), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    let verifier = B64.encode(bytes);
    let challenge = B64.encode(Sha256::digest(verifier.as_bytes()));
    app.opener()
        .open_url(format!("{server}/login?desktop={port}.{challenge}"), None::<&str>)
        .map_err(|e| e.to_string())?;

    // Anything on this computer can visit the loopback address. A visit with a wrong code is turned down by the server
    // (the code is tied to this proof key), so keep listening for the real one until the time is up.
    let name = crate::name(app);
    let done = wait_for(&listener, Duration::from_mins(10), |line| {
        let code = code_from_request(line)?;
        let done = redeem(server, &code, &verifier, |token| save(app, server, token));
        let page = end_page(&name, &done);
        if let Err(Failed::Other(e)) = &done {
            eprintln!("desktop sign-in code didn't work: {e}");
            say_failed(app);
            crate::show_main(app);
            return Some((page, None));
        }
        Some((page, Some(done)))
    })?;
    let Ok(token) = done else {
        // The server says why itself when this app is too old.
        menu_bar::current(app, server);
        crate::show_main(app);
        return Err("this app is too old".into());
    };
    tried().get_or_insert_with(HashSet::new).insert(server.to_string());
    resume(app, server, &token);
    crate::show_main(app);
    come_back(app, listener);
    Ok(())
}

/// Swaps the code for a session and saves it. Only after both is the person signed in.
fn redeem(server: &str, code: &str, verifier: &str, save: impl FnOnce(&str) -> Result<(), String>) -> Result<String, Failed> {
    let token = swap(server, code, verifier).map_err(|e| match e {
        ureq::Error::StatusCode(426) => Failed::TooOld,
        e => Failed::Other(e.to_string()),
    })?;
    save(&token).map_err(Failed::Other)?;
    Ok(token)
}

/// Trades the one-time code and proof key for a session token.
fn swap(server: &str, code: &str, verifier: &str) -> Result<String, ureq::Error> {
    let reply: serde_json::Value = agent()
        .post(format!("{server}/auth/desktop"))
        .send_json(serde_json::json!({ "code": code, "verifier": verifier, "version": VERSION }))?
        .body_mut()
        .read_json()?;
    reply["token"].as_str().filter(|t| token_ok(t)).map(str::to_string).ok_or_else(|| std::io::Error::other("no session in the reply").into())
}

/// Keeps answering for a while after signing in, so the page's Open button can bring the app forward.
fn come_back(app: &AppHandle, listener: TcpListener) {
    let app = app.clone();
    std::thread::spawn(move || {
        let page = end_page(&crate::name(&app), &Ok(String::new()));
        let _ = wait_for(&listener, Duration::from_mins(5), |line| {
            line.starts_with("GET /open ").then(|| {
                crate::show_main(&app);
                (page.clone(), None::<()>)
            })
        });
    });
}

/// Answers the browser's visits to the loopback address. `answer` gives the page for one, and what to stop with when it's
/// the last. The page is sent after that work is done, so it can say how it went.
fn wait_for<T>(listener: &TcpListener, wait: Duration, answer: impl Fn(&str) -> Option<(String, Option<T>)>) -> Result<T, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let until = Instant::now() + wait;
    while Instant::now() < until {
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(200));
            continue;
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        // Only the request line, and never more than a few kilobytes of it.
        let _ = BufReader::new((&stream).take(8 * 1024)).read_line(&mut line);
        let (status, (body, last)) = answer(&line).map_or_else(|| ("404 Not Found", ("Not found".into(), None)), |a| ("200 OK", a));
        let _ = write!(stream, "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\nconnection: close\r\n\r\n{body}");
        if let Some(last) = last {
            return Ok(last);
        }
    }
    Err("sign-in timed out".into())
}

/// What the browser shows at the end. The address, with its one-time code, leaves the browser's history.
fn end_page(name: &str, done: &Result<String, Failed>) -> String {
    let (state, head, text) = match done {
        Ok(_) => ("done", "You’re signed in", "{name} is open on your Mac. You can close this page."),
        Err(Failed::TooOld) => ("failed", "Sign-in didn’t finish", "This version of the app is too old to sign in. Update it, then try again."),
        Err(Failed::Other(_)) => ("failed", "Sign-in didn’t finish", "Try again."),
    };
    include_str!("../../page/signed-in.html").replace("{state}", state).replace("{head}", head).replace("{text}", text).replace("{name}", name)
}

/// The code from a request line like "GET /?code=abc HTTP/1.1".
fn code_from_request(line: &str) -> Option<String> {
    let target = line.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    let code = url.query_pairs().find(|(k, _)| k == "code")?.1.into_owned();
    (!code.is_empty() && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then_some(code)
}

/// Hands a session to the window: the server sets it as the window's cookie and opens the dashboard.
fn resume(app: &AppHandle, server: &str, token: &str) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.eval(hand_over(server, token));
    menu_bar::tell(app, Ask::SignedIn(server.to_string(), token.to_string()));
}

/// The script that signs the window in. A sign-in can finish minutes after it began, on whatever page shows by then, so
/// the script first makes sure that's the start screen or this server. Plain comparisons only, before the token is
/// used: a page can replace any function the script would call, but not `location` or `!==`.
fn hand_over(server: &str, token: &str) -> String {
    // The token was checked to be base64url, and all go in as JSON strings, so none can become script.
    let origin = serde_json::to_string(server).unwrap_or_default();
    // Only Windows serves the start screen from a web address: see is_start_page.
    let windows = if cfg!(windows) { r#" && location.origin !== "http://tauri.localhost""# } else { "" };
    let action = serde_json::to_string(&format!("{server}/auth/resume")).unwrap_or_default();
    let token = serde_json::to_string(token).unwrap_or_default();
    format!(
        r#"(() => {{ if (location.origin !== {origin} && location.protocol !== "tauri:"{windows}) return;
const f = document.createElement("form"); f.method = "post"; f.action = {action};
for (const [name, value] of [["token", {token}], ["version", "{VERSION}"]]) {{
const i = document.createElement("input"); i.type = "hidden"; i.name = name; i.value = value; f.append(i); }}
document.documentElement.append(f); f.submit(); }})()"#
    )
}

/// The Mac ties an entry to the build that saved it. These never ask the person: main switches the questions off.
#[cfg(target_os = "macos")]
mod mac {
    use security_framework::item::{ItemClass, ItemSearchOptions, Reference, SearchResult};
    use security_framework::os::macos::keychain::SecKeychain;
    use security_framework::os::macos::passwords::find_generic_password;

    /// The saved session, or None when there is none or this build may not read it. Nothing is deleted here: a keychain
    /// that is only locked is refused too, and saving and signing out delete first anyway.
    /// `keychain` is None for the person's own; tests name their own file.
    pub fn read(keychain: Option<&SecKeychain>, service: &str, account: &str) -> Option<String> {
        let (secret, _) = find_generic_password(keychain.map(std::slice::from_ref), service, account).ok()?;
        String::from_utf8(secret.to_owned()).ok()
    }

    /// Deletes without reading. Through the item itself: deleting by search is refused for one an older build made.
    pub fn delete(keychain: Option<&SecKeychain>, service: &str, account: &str) {
        let mut entry = ItemSearchOptions::new();
        entry.class(ItemClass::generic_password()).service(service).account(account).load_refs(true);
        if let Some(k) = keychain {
            entry.keychains(std::slice::from_ref(k));
        }
        for found in entry.search().unwrap_or_default() {
            if let SearchResult::Ref(Reference::KeychainItem(item)) = found {
                item.delete();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An entry made by another program stands in for one an older build saved. It lives in a keychain file of its own,
    /// made with a home of its own, so the person's keychains and their list are never touched.
    #[cfg(target_os = "macos")]
    #[test]
    fn an_entry_this_build_may_not_read_is_replaced_without_a_question() {
        use security_framework::os::macos::{keychain::SecKeychain, passwords::find_generic_password};
        let _quiet = SecKeychain::disable_user_interaction().expect("questions off, or this test could open a box");
        let home = std::env::temp_dir().join(format!("calvio-keychain-test-{}", std::process::id()));
        std::fs::create_dir_all(home.join("Library/Preferences")).unwrap();
        let file = home.join("made-up.keychain");
        let path = file.to_str().unwrap();
        let security = |args: &[&str]| {
            let done = std::process::Command::new("/usr/bin/security").args(args).env("HOME", &home).env("CFFIXED_USER_HOME", &home).status();
            assert!(done.is_ok_and(|s| s.success()), "security {args:?}");
        };
        security(&["create-keychain", "-p", "made-up", path]);
        security(&["add-generic-password", "-s", "made-up-service", "-a", "made-up-account", "-w", "old-made-up", path]);

        let keychain = SecKeychain::open(&file).unwrap();
        let found = || find_generic_password(Some(std::slice::from_ref(&keychain)), "made-up-service", "made-up-account");
        let refused = || found().is_err_and(|e| e.code() != -25300); // -25300 is "no such entry"
        assert!(refused(), "refused, not missing");
        assert_eq!(super::mac::read(Some(&keychain), "made-up-service", "made-up-account"), None);
        assert!(refused(), "reading leaves it there");
        super::mac::delete(Some(&keychain), "made-up-service", "made-up-account");
        assert!(found().is_err_and(|e| e.code() == -25300), "gone");
        keychain.set_generic_password("made-up-service", "made-up-account", b"new-made-up").unwrap();
        assert_eq!(super::mac::read(Some(&keychain), "made-up-service", "made-up-account").as_deref(), Some("new-made-up"));
        super::mac::delete(Some(&keychain), "made-up-service", "made-up-account");
        assert!(found().is_err_and(|e| e.code() == -25300));
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn spots_the_servers_hand_off_to_the_account_service() {
        let u = Url::parse("https://account.example/authorize?client_id=booking&redirect_uri=https%3A%2F%2Fbook.example%2Fauth%2Fcallback&state=s").unwrap();
        assert_eq!(server_of_sign_in(&u).as_deref(), Some("https://book.example"));
        let google = Url::parse("https://accounts.google.com/o/oauth2/v2/auth?client_id=x&redirect_uri=https%3A%2F%2Fbook.example%2Foauth%2Fgoogle%2Fcallback").unwrap();
        assert_eq!(server_of_sign_in(&google), None);
        assert_eq!(server_of_sign_in(&Url::parse("https://book.example/authorize").unwrap()), None);
    }

    #[test]
    fn sends_a_self_hosted_servers_sign_in_page_to_the_browser() {
        let u = Url::parse("http://localhost:8787/login").unwrap();
        assert_eq!(server_of_login(&u).as_deref(), Some("http://localhost:8787"));
        assert_eq!(server_of_login(&Url::parse("https://book.example/login?next=x").unwrap()).as_deref(), Some("https://book.example"));
        for u in ["https://book.example/login?out", "https://book.example/login?desktop=1234.abc", "https://book.example/dashboard", "tauri://localhost/login"] {
            assert_eq!(server_of_login(&Url::parse(u).unwrap()), None, "{u}");
        }
    }

    #[test]
    fn plain_http_signs_in_to_this_computer_only() {
        for u in ["http://127.0.0.1:8787/login", "http://[::1]:8787/login", "http://localhost/login"] {
            assert!(server_of_login(&Url::parse(u).unwrap()).is_some(), "{u}");
        }
        for u in ["http://book.example/login", "http://192.168.1.5:8787/login", "http://localhost.book.example/login"] {
            assert_eq!(server_of_login(&Url::parse(u).unwrap()), None, "{u}");
        }
        let hosted = Url::parse("https://account.example/authorize?client_id=booking&redirect_uri=http%3A%2F%2Fbook.example%2Fauth%2Fcallback").unwrap();
        assert_eq!(server_of_sign_in(&hosted), None);
    }

    #[test]
    fn knows_the_signed_out_page() {
        assert!(is_signed_out(&Url::parse("https://book.example/login?out").unwrap()));
        for u in ["https://book.example/login", "http://book.example/login?out", "https://book.example/x?out", "tauri://localhost/index.html?out"] {
            assert!(!is_signed_out(&Url::parse(u).unwrap()), "{u}");
        }
    }

    /// https used to fail before it reached the server, because nothing asked for the system's encryption. Here the other
    /// end hangs up, so the request fails, but only after this side has said hello in TLS.
    #[test]
    fn https_requests_start_a_secure_connection() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let heard = std::thread::spawn(move || {
            let mut first = [0u8; 1];
            server.accept().unwrap().0.read_exact(&mut first).unwrap();
            first[0]
        });
        assert!(agent().get(format!("https://127.0.0.1:{port}/")).call().is_err());
        assert_eq!(heard.join().unwrap(), 0x16, "a TLS handshake");
    }

    #[test]
    fn only_a_real_token_is_kept_or_used() {
        assert!(token_ok(&"A".repeat(43)));
        assert!(token_ok("abc-DEF_123-abc-DEF_123"));
        for bad in ["", "short", "\"; alert(1); \"xxxxxxxxxxxxxxxxxx", "with space xxxxxxxxxxxxxxx", &"a".repeat(129)] {
            assert!(!token_ok(bad), "{bad}");
        }
    }

    #[test]
    fn a_late_sign_in_checks_the_page_before_it_uses_the_token() {
        let js = hand_over("https://book.example", "abc-DEF_123-abc-DEF_123");
        let (check, rest) = js.split_once("return;").unwrap();
        assert!(check.contains(r#"location.origin !== "https://book.example""#));
        assert!(!check.contains("abc-DEF") && rest.contains("abc-DEF"));
        assert_eq!(check.contains("tauri.localhost"), cfg!(windows), "on a Mac any program could answer there");
    }

    /// A booking server that answers one request.
    fn server(status: &'static str, body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let mut stream = listener.accept().unwrap().0;
            let (mut read, mut size) = (BufReader::new(stream.try_clone().unwrap()), 0);
            loop {
                let mut line = String::new();
                read.read_line(&mut line).unwrap();
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    size = n.trim().parse().unwrap();
                }
                if line.trim().is_empty() {
                    break;
                }
            }
            read.read_exact(&mut vec![0; size]).unwrap();
            write!(stream, "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).unwrap();
        });
        at
    }

    #[test]
    fn the_browser_says_signed_in_only_once_the_session_is_saved() {
        const TOKEN: &str = r#"{"token":"abc-DEF_123-abc-DEF_123"}"#;
        let saves = |_: &str| Ok(());
        let page = |status, body, save: fn(&str) -> Result<(), String>| end_page("Calvio", &redeem(&server(status, body), "code", "proof", save));
        assert!(page("200 OK", TOKEN, saves).contains("You’re signed in."));
        let refused = page("400 Bad Request", "{}", saves);
        let too_old = page("426 Upgrade Required", "{}", saves);
        for failed in [&refused, &too_old, &page("200 OK", "{}", saves), &page("200 OK", TOKEN, |_| Err("the keychain said no".into()))] {
            assert!(failed.contains("Sign-in didn’t finish.") && !failed.contains("signed in"), "{failed}");
        }
        assert!(too_old.contains("too old") && !refused.contains("too old"));
    }

    #[test]
    fn the_browser_waits_for_the_answer_and_a_failed_visit_is_not_the_last() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = listener.local_addr().unwrap();
        let browser = std::thread::spawn(move || {
            ["/favicon.ico", "/?code=wrong", "/?code=right"].map(|path| {
                let mut stream = std::net::TcpStream::connect(at).unwrap();
                stream.write_all(format!("GET {path} HTTP/1.1\r\n\r\n").as_bytes()).unwrap();
                let mut got = String::new();
                let _ = stream.read_to_string(&mut got);
                got
            })
        });
        let last = wait_for(&listener, Duration::from_secs(20), |line| {
            let code = code_from_request(line)?;
            let right = code == "right";
            Some((format!("page for {code}"), right.then_some(code)))
        });
        assert_eq!(last.as_deref(), Ok("right"));
        let [icon, wrong, right] = browser.join().unwrap();
        assert!(icon.starts_with("HTTP/1.1 404") && wrong.ends_with("page for wrong") && right.ends_with("page for right"));
    }

    #[test]
    fn reads_only_a_clean_code_from_the_browser() {
        assert_eq!(code_from_request("GET /?code=Ab-_9 HTTP/1.1\r\n").as_deref(), Some("Ab-_9"));
        assert_eq!(code_from_request("GET /favicon.ico HTTP/1.1\r\n"), None);
        assert_eq!(code_from_request("GET /?code=%22%3Balert(1) HTTP/1.1\r\n"), None);
        assert_eq!(code_from_request("POST /?code=abc HTTP/1.1\r\n"), None);
    }
}
