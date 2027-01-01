// The app's own updates. Once a day it looks for a newer version, checks it and keeps it ready; a press puts it in place
// of this one. A download counts only if our key signed it for this kind of Mac and the version it says, Apple's check
// finds the same app from the same team in it, and it starts.

use crate::{meetings::due, server, version};
use minisign_verify::{PublicKey, Signature};
use serde_json::Value;
use std::{
    ffi::CString,
    fs,
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
    process::Command,
    thread,
    time::Duration,
};
use url::Url;

const DAY: i64 = 24 * 60 * 60 * 1000;

/// A checked new version, waiting to be put in.
#[derive(Clone, Debug)]
pub struct Ready {
    new: PathBuf,
    app: PathBuf,
    requirement: String,
}

impl Ready {
    /// Only for the pictures.
    #[cfg(feature = "pictures")]
    pub fn sample() -> Self {
        Self { new: PathBuf::new(), app: PathBuf::new(), requirement: String::new() }
    }

    /// Puts it in place of this app, which then only has to start again.
    pub fn install(&self) -> Result<(), String> {
        // Someone may have put a newer one in by hand since. That one stays.
        if info(&self.app, "CFBundleShortVersionString").is_some_and(|there| version::older(server::VERSION, &there)) {
            return Ok(());
        }
        swap(&self.new, &self.app, &self.requirement)
    }
}

/// Looks once a day until there is a new version, for as long as the app runs. On a thread of its own.
// shortcut: a still newer version is only found after the next start. Look on if people leave one waiting for weeks.
pub fn watch(folder: &Path, ready: impl FnOnce(Ready)) {
    // The first look at the bookings goes first. And a new version that falls over as it starts leaves the old one there,
    // which `here` clears away.
    thread::sleep(Duration::from_secs(10));
    let Some(source) = Source::here() else { return };
    let mut last = None;
    loop {
        // By the wall clock, so a Mac that slept isn't a day late.
        if due(last, crate::shell::now(), DAY) {
            match source.newer(server::VERSION) {
                // Doesn't count as today's look, so a Mac with no network yet asks again in ten minutes.
                Err(e) => eprintln!("no list of versions: {e}"),
                Ok(found) => {
                    last = Some(crate::shell::now());
                    match found.map(|found| source.bring(&found, &folder.join("update"))) {
                        Some(Ok(new)) => return ready(new),
                        Some(Err(e)) => eprintln!("no update: {e}"),
                        None => {}
                    }
                }
            }
        }
        thread::sleep(Duration::from_mins(10));
    }
}

/// Where this build's updates come from, and what they have to match.
struct Source {
    feed: String,
    key: String,
    app: PathBuf,
    requirement: String,
}

impl Source {
    /// None for a build that wasn't given a feed and its key, one signed for this Mac only, and an app in a folder
    /// it can't change. Those only link to the download.
    fn here() -> Option<Self> {
        let (feed, key) = (option_env!("APP_UPDATES")?, option_env!("APP_UPDATE_KEY")?);
        let app = bundle(&std::env::current_exe().ok()?)?;
        let requirement = requirement(&app)?;
        can_change(&app).then(|| Self { feed: feed.into(), key: key.into(), app, requirement })
    }

    fn newer(&self, mine: &str) -> Result<Option<Found>, String> {
        let feed = serde_json::from_slice(&fetch(&self.feed, 1 << 20)?).map_err(|e| format!("it can't be read: {e}"))?;
        Ok(Found::newer(mine, &feed))
    }

    fn bring(&self, found: &Found, folder: &Path) -> Result<Ready, String> {
        let zip = fetch(&found.url, 500 << 20)?;
        found.genuine(&zip, &self.key)?;
        let new = unpack(&zip, folder)?;
        verify(&new, &self.requirement)?;
        starts(&new, &found.version)?;
        Ok(Ready { new, app: self.app.clone(), requirement: self.requirement.clone() })
    }
}

/// How the feed and the signature call this kind of Mac.
fn platform() -> String {
    format!("darwin-{}", std::env::consts::ARCH)
}

/// A newer version, as the feed tells it: `{"version", "platforms": {"darwin-aarch64": {"url", "signature"}}}`.
struct Found {
    version: String,
    url: String,
    signature: String,
}

impl Found {
    fn newer(mine: &str, feed: &Value) -> Option<Self> {
        let version = feed["version"].as_str().filter(|v| version::older(mine, v))?;
        let this = &feed["platforms"][platform()];
        Some(Self { version: version.into(), url: this["url"].as_str()?.into(), signature: this["signature"].as_str()?.into() })
    }

    fn genuine(&self, zip: &[u8], key: &str) -> Result<(), String> {
        let not = |e| format!("the download isn't signed by us: {e}");
        let signature = Signature::decode(&self.signature).map_err(not)?;
        PublicKey::from_base64(key).and_then(|key| key.verify(zip, &signature, false)).map_err(not)?;
        // Nobody signs the feed. The signature covers this comment, so neither an old build nor one for another kind of Mac
        // can be passed off as this one.
        let this = format!("{} {}", platform(), self.version);
        if signature.trusted_comment() == this { Ok(()) } else { Err(format!("the download isn't signed as {this}")) }
    }
}

fn fetch(url: &str, most: u64) -> Result<Vec<u8>, String> {
    let at = Url::parse(url).ok().filter(server::private).ok_or_else(|| format!("{url} isn't a safe address"))?;
    let failed = |e| format!("{at} didn't arrive: {e}");
    let asked = server::agent().get(at.as_str()).config().timeout_global(Some(Duration::from_mins(20))).build().call();
    let mut reply = asked.map_err(failed)?;
    // Redirects aren't followed, and read as an answer of their own.
    if !reply.status().is_success() {
        return Err(format!("{at} answered {}", reply.status()));
    }
    reply.body_mut().with_config().limit(most).read_to_vec().map_err(failed)
}

/// Unpacks the one app in `zip` into `folder`, which holds nothing else.
fn unpack(zip: &[u8], folder: &Path) -> Result<PathBuf, String> {
    clear(folder)?;
    let file = folder.join("download.zip");
    fs::create_dir_all(folder).and_then(|()| fs::write(&file, zip)).map_err(|e| format!("the download couldn't be kept: {e}"))?;
    run(Command::new("/usr/bin/ditto").args(["-x", "-k"]).arg(&file).arg(folder), "the download couldn't be unpacked")?;
    let _ = fs::remove_file(&file);
    let inside = fs::read_dir(folder).map_err(|e| e.to_string())?;
    inside.flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|e| e == "app")).ok_or_else(|| "there's no app in the download".into())
}

/// `/Applications/Calvio.app` for `/Applications/Calvio.app/Contents/MacOS/calvio`. None outside an app.
fn bundle(program: &Path) -> Option<PathBuf> {
    let macos = program.parent()?;
    let app = macos.parent()?.parent()?;
    (macos.ends_with("Contents/MacOS") && app.extension()? == "app").then(|| app.to_path_buf())
}

/// What Apple's check calls this app: its id and its team. None without a certificate, where only this very build matches.
fn requirement(app: &Path) -> Option<String> {
    let out = Command::new("/usr/bin/codesign").args(["-d", "-r-"]).arg(app).output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().find_map(|l| l.strip_prefix("designated => ")).map(str::to_string)
}

/// A new app that can't start would leave nobody with an app, so it has to say its version first.
fn starts(new: &Path, version: &str) -> Result<(), String> {
    // macOS won't open an app made for a later macOS.
    let three = |v: String| format!("{v}.0.0").split('.').take(3).collect::<Vec<_>>().join(".");
    let needs = info(new, "LSMinimumSystemVersion");
    let has = told(Command::new("/usr/bin/sw_vers").arg("-productVersion"));
    if let (Some(needs), Some(has)) = (needs, has)
        && version::older(&three(has), &three(needs.clone()))
    {
        return Err(format!("version {version} needs macOS {needs}"));
    }
    match version_of(new) {
        Some(says) if says == version => Ok(()),
        other => Err(format!("the download should be version {version}, and says {other:?}")),
    }
}

/// Asks the app itself, so None for one that can't run here.
fn version_of(app: &Path) -> Option<String> {
    told(Command::new(app.join("Contents/MacOS/calvio")).arg("--version"))
}

/// What its Info.plist says, without running it.
fn info(app: &Path, key: &str) -> Option<String> {
    told(Command::new("/usr/libexec/PlistBuddy").args(["-c", &format!("Print :{key}")]).arg(app.join("Contents/Info.plist")))
}

fn told(command: &mut Command) -> Option<String> {
    let out = command.output().ok().filter(|out| out.status.success())?;
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Where the new app is made ready, and the old one waits until the new one has started.
fn beside(app: &Path) -> PathBuf {
    app.with_extension("new")
}

/// Clears what was left there too. An app someone else put in could be moved but not cleared away, so it isn't touched.
fn can_change(app: &Path) -> bool {
    let beside = beside(app);
    let owner = |p: &Path| fs::metadata(p).map(|m| m.uid()).ok();
    let (one, other) = (beside.join("one"), beside.join("other"));
    let can = clear(&beside).is_ok()
        && fs::create_dir_all(&one).and_then(|()| fs::create_dir(&other)).is_ok()
        && owner(&beside) == owner(app)
        // Not every disk can do this.
        && change_places(&one, &other).is_ok();
    let _ = fs::remove_dir_all(&beside);
    can
}

/// Copies `new` beside `app`, checks the copy against `requirement` (codesign's words), then the two change places.
/// On any error `app` is as it was.
fn swap(new: &Path, app: &Path, requirement: &str) -> Result<(), String> {
    let beside = beside(app);
    clear(&beside)?;
    // What is checked is the copy that goes in, so nothing can change in between.
    let done = run(Command::new("/usr/bin/ditto").arg(new).arg(&beside), "The new version couldn't be copied")
        .and_then(|()| verify(&beside, requirement))
        .and_then(|()| change_places(&beside, app));
    if done.is_err() {
        // Best effort: what is left here is cleared before the next try.
        let _ = fs::remove_dir_all(&beside);
    }
    done
}

/// In one step, so there is an app there at every moment, even if the power goes.
fn change_places(one: &Path, other: &Path) -> Result<(), String> {
    let path = |p: &Path| CString::new(p.as_os_str().as_bytes()).map_err(|e| e.to_string());
    let (from, to) = (path(one)?, path(other)?);
    // SAFETY: both are whole C strings that outlive the call.
    if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_SWAP) } == 0 {
        return Ok(());
    }
    Err(format!("The new version couldn't be moved in: {}", std::io::Error::last_os_error()))
}

fn verify(bundle: &Path, requirement: &str) -> Result<(), String> {
    let mut codesign = Command::new("/usr/bin/codesign");
    codesign.args(["--verify", "--deep", "--strict"]).arg(format!("-R={requirement}")).arg(bundle);
    run(&mut codesign, "The new version isn't signed as this app")
}

fn run(command: &mut Command, what: &str) -> Result<(), String> {
    let out = command.output().map_err(|e| format!("{what}: {e}"))?;
    if out.status.success() { Ok(()) } else { Err(format!("{what}: {}", String::from_utf8_lossy(&out.stderr).trim())) }
}

fn clear(folder: &Path) -> Result<(), String> {
    match fs::remove_dir_all(folder) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{} couldn't be removed: {e}", folder.display())),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::one_answer;
    use minisign::KeyPair;
    use serde_json::json;

    const OURS: &str = "identifier \"test.calvio\"";

    /// A folder of its own, removed at the end.
    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("calvio-swap-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sh(program: &str, args: &[&str], path: &Path) {
        run(Command::new(program).args(args).arg(path), program).unwrap();
    }

    /// A small signed app. `says` is the version it gives.
    fn app(at: &Path, id: &str, says: &str, extra_bytes: usize) {
        fs::create_dir_all(at.join("Contents/MacOS")).unwrap();
        fs::create_dir_all(at.join("Contents/Resources")).unwrap();
        fs::write(at.join("Contents/MacOS/calvio"), format!("#!/bin/sh\necho {says}\n")).unwrap();
        sh("/bin/chmod", &["755"], &at.join("Contents/MacOS/calvio"));
        fs::write(at.join("Contents/Resources/big"), vec![7; extra_bytes]).unwrap();
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>{id}</string><key>CFBundleShortVersionString</key><string>{says}</string><key>CFBundleExecutable</key><string>calvio</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>"#
        );
        fs::write(at.join("Contents/Info.plist"), plist).unwrap();
        sh("/usr/bin/codesign", &["--force", "--sign", "-", "--identifier", id], at);
    }

    fn says(app: &Path) -> String {
        version_of(app).unwrap()
    }

    /// The folder holds the app, its backup if there is one, and the download: never a half copy.
    fn names(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    fn installed(name: &str) -> (Folder, PathBuf, PathBuf) {
        let folder = Folder::new(name);
        let (old, new) = (folder.0.join("Calvio.app"), folder.0.join("download.app"));
        app(&old, "test.calvio", "old", 0);
        (folder, old, new)
    }

    #[test]
    fn puts_the_new_app_in_and_keeps_the_old_one() {
        let (folder, old, new) = installed("works");
        for (version, before) in [("new", "old"), ("newer", "new")] {
            app(&new, "test.calvio", version, 0);
            swap(&new, &old, OURS).unwrap();
            assert_eq!((says(&old).as_str(), says(&beside(&old)).as_str()), (version, before), "what was left last time doesn't get in the way");
            verify(&old, OURS).unwrap();
        }
        assert_eq!(names(&folder.0), ["Calvio.app", "Calvio.new", "download.app"]);
    }

    #[test]
    fn refuses_another_app_and_one_changed_after_signing() {
        let (folder, old, new) = installed("wrong");
        app(&new, "test.someone-else", "theirs", 0);
        assert!(swap(&new, &old, OURS).unwrap_err().starts_with("The new version isn't signed as this app"));
        fs::remove_dir_all(&new).unwrap();
        app(&new, "test.calvio", "new", 0);
        fs::write(new.join("Contents/Resources/big"), "changed").unwrap();
        assert!(swap(&new, &old, OURS).unwrap_err().starts_with("The new version isn't signed as this app"));
        assert_eq!(says(&old), "old");
        assert_eq!(names(&folder.0), ["Calvio.app", "download.app"]);
    }

    #[test]
    fn a_download_broken_halfway_is_refused() {
        let (folder, old, new) = installed("halfway");
        app(&new, "test.calvio", "new", 4096);
        fs::remove_file(new.join("Contents/Resources/big")).unwrap();
        assert!(swap(&new, &old, OURS).is_err());
        assert!(swap(&folder.0.join("never-arrived.app"), &old, OURS).unwrap_err().starts_with("The new version couldn't be copied"));
        assert_eq!(says(&old), "old");
        assert_eq!(names(&folder.0), ["Calvio.app", "download.app"]);
    }

    #[test]
    fn two_apps_change_places_or_neither_moves() {
        let (folder, old, new) = installed("places");
        assert!(change_places(&new, &old).unwrap_err().starts_with("The new version couldn't be moved in"));
        assert_eq!(names(&folder.0), ["Calvio.app"]);
        app(&new, "test.calvio", "new", 0);
        change_places(&new, &old).unwrap();
        assert_eq!((says(&old), says(&new)), ("new".into(), "old".into()));
    }

    /// A real full disk: a 4 MB one, and a new app of 8 MB.
    #[test]
    fn with_no_room_the_old_app_stays() {
        struct Disk(PathBuf);
        impl Drop for Disk {
            fn drop(&mut self) {
                let _ = Command::new("/usr/bin/hdiutil").args(["detach", "-quiet", "-force"]).arg(&self.0).status();
            }
        }
        let folder = Folder::new("room");
        let (image, mount, new) = (folder.0.join("small.dmg"), folder.0.join("small"), folder.0.join("download.app"));
        sh("/usr/bin/hdiutil", &["create", "-quiet", "-size", "4m", "-fs", "HFS+", "-volname", "CalvioSwapTest"], &image);
        fs::create_dir(&mount).unwrap();
        run(Command::new("/usr/bin/hdiutil").args(["attach", "-quiet", "-nobrowse", "-mountpoint"]).arg(&mount).arg(&image), "attach").unwrap();
        let _disk = Disk(mount.clone());
        let old = mount.join("Calvio.app");
        app(&old, "test.calvio", "old", 0);
        app(&new, "test.calvio", "new", 8 << 20);
        assert!(!can_change(&old), "HFS+ has no such step, so an app there keeps the download link");
        assert!(swap(&new, &old, OURS).unwrap_err().starts_with("The new version couldn't be copied"));
        assert_eq!(says(&old), "old");
        verify(&old, OURS).unwrap();
        assert!(!beside(&old).exists(), "the half copy is cleared");
    }

    fn signed(keys: &KeyPair, zip: &[u8], comment: &str) -> String {
        minisign::sign(None, &keys.sk, zip, Some(comment), None).unwrap().to_string()
    }

    fn found(version: &str, signature: String) -> Found {
        Found { version: version.into(), url: String::new(), signature }
    }

    #[test]
    fn only_a_newer_version_for_this_mac_counts() {
        let this = format!("darwin-{}", std::env::consts::ARCH);
        let feed = |version: &str, mac: &str| json!({ "version": version, "platforms": { mac: { "url": "https://calvio.example/a.zip", "signature": "s" } } });
        assert_eq!(Found::newer("1.9.0", &feed("1.10.0", &this)).unwrap().url, "https://calvio.example/a.zip");
        for (version, mac) in [("1.9.0", this.as_str()), ("1.8.9", &this), ("soon", &this), ("2.0.0", "windows-x86_64")] {
            assert!(Found::newer("1.9.0", &feed(version, mac)).is_none(), "{version} {mac}");
        }
        assert!(Found::newer("1.9.0", &json!({})).is_none());
    }

    #[test]
    fn a_download_is_taken_only_as_signed_by_us_for_this_mac_and_its_version() {
        let (ours, theirs) = (KeyPair::generate_unencrypted_keypair().unwrap(), KeyPair::generate_unencrypted_keypair().unwrap());
        let (key, this) = (ours.pk.to_base64(), format!("{} 1.2.3", platform()));
        let good = signed(&ours, b"zip", &this);
        found("1.2.3", good.clone()).genuine(b"zip", &key).unwrap();
        for (what, one, zip) in [
            ("changed on the way", found("1.2.3", good.clone()), &b"zap"[..]),
            ("an old build called new", found("9.9.9", good.clone()), b"zip"),
            ("the version put in afterwards", found("9.9.9", good.replace("1.2.3", "9.9.9")), b"zip"),
            ("for another kind of Mac", found("1.2.3", signed(&ours, b"zip", "darwin-other 1.2.3")), b"zip"),
            ("another key", found("1.2.3", signed(&theirs, b"zip", &this)), b"zip"),
            ("no signature", found("1.2.3", String::new()), b"zip"),
        ] {
            assert!(one.genuine(zip, &key).is_err(), "{what}");
        }
    }

    /// From the feed to the new app in place, over the network, with a real signature.
    #[test]
    fn an_update_goes_from_the_feed_into_place() {
        let (folder, old, new) = installed("whole");
        let (keys, zip, to) = (KeyPair::generate_unencrypted_keypair().unwrap(), folder.0.join("new.zip"), folder.0.join("update"));
        let bring = |mine: &str, requirement: &str, signed_as: &str| {
            let bytes = fs::read(&zip).unwrap();
            let signature = signed(&keys, &bytes, &format!("{} {signed_as}", platform()));
            let feed = json!({ "version": "99.0.0", "platforms": { platform(): { "url": serve(bytes), "signature": signature } } }).to_string();
            let source = Source { feed: one_answer("200 OK", feed.leak()), key: keys.pk.to_base64(), app: old.clone(), requirement: requirement.into() };
            source.newer(mine).unwrap().map(|found| source.bring(&found, &to))
        };
        let pack = || run(Command::new("/usr/bin/ditto").args(["-c", "-k", "--keepParent"]).arg(&new).arg(&zip), "zip").unwrap();
        app(&new, "test.calvio", "99.0.0", 0);
        pack();

        assert!(bring("99.0.0", OURS, "99.0.0").is_none(), "nothing newer, nothing fetched");
        assert!(bring("0.1.0", OURS, "0.1.0").unwrap().unwrap_err().contains("isn't signed as"));
        assert!(!to.exists(), "what isn't ours is never unpacked");
        assert!(bring("0.1.0", "identifier \"test.someone-else\"", "99.0.0").unwrap().unwrap_err().starts_with("The new version isn't signed as this app"));

        let ready = bring("0.1.0", OURS, "99.0.0").unwrap().unwrap();
        assert_eq!(says(&old), "old", "nothing changes before the press");
        ready.install().unwrap();
        assert_eq!(says(&old), "99.0.0");

        app(&old, "test.calvio", "100.0.0", 0);
        ready.install().unwrap();
        assert_eq!(says(&old), "100.0.0", "a newer one put in by hand stays");

        app(&new, "test.calvio", "98.0.0", 0);
        pack();
        assert!(bring("0.1.0", OURS, "99.0.0").unwrap().unwrap_err().contains("says Some(\"98.0.0\")"), "an old program in a new package");
    }

    #[test]
    fn an_app_that_cannot_start_here_is_refused() {
        let (_folder, old, _) = installed("starts");
        let needs = |macos: &str| {
            sh("/usr/libexec/PlistBuddy", &["-c", &format!("Add :LSMinimumSystemVersion string {macos}")], &old.join("Contents/Info.plist"));
            let can = starts(&old, "old");
            sh("/usr/libexec/PlistBuddy", &["-c", "Delete :LSMinimumSystemVersion"], &old.join("Contents/Info.plist"));
            can
        };
        needs("11.0").unwrap();
        assert!(needs("99.1").unwrap_err().ends_with("needs macOS 99.1"));
        fs::write(old.join("Contents/MacOS/calvio"), "not a program for this Mac").unwrap();
        assert!(starts(&old, "old").unwrap_err().ends_with("says None"));
    }

    /// Answers one request with these bytes.
    fn serve(bytes: Vec<u8>) -> String {
        use std::io::{BufRead, BufReader, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}/new.zip", listener.local_addr().unwrap());
        thread::spawn(move || {
            let Ok((mut stream, _)) = listener.accept() else { return };
            let asked = BufReader::new(stream.try_clone().unwrap());
            asked.lines().map_while(Result::ok).find(String::is_empty);
            let _ = write!(stream, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", bytes.len());
            let _ = stream.write_all(&bytes);
        });
        at
    }

    #[test]
    fn a_wrong_address_or_answer_brings_nothing() {
        for (url, why) in [("http://calvio.example/latest.json", "safe address"), ("file:///etc/hosts", "safe address"), ("latest.json", "safe address")] {
            assert!(fetch(url, 9).unwrap_err().contains(why), "{url}");
        }
        assert!(fetch(&one_answer("302 Found", "elsewhere"), 99).unwrap_err().contains("answered 302"));
        assert!(fetch(&one_answer("404 Not Found", "no"), 99).is_err());
        assert!(fetch(&one_answer("200 OK", "more than nine"), 9).is_err());
    }

    #[test]
    fn only_an_app_with_a_team_in_a_folder_it_can_change_updates_itself() {
        let (folder, old, _) = installed("who");
        assert_eq!(bundle(&old.join("Contents/MacOS/calvio")), Some(old.clone()));
        assert_eq!(bundle(Path::new("/src/target/debug/calvio")), None);
        assert_eq!(requirement(&old), None, "signed for this Mac only");
        sh("/usr/bin/codesign", &["--force", "--sign", "-", &format!("-r=designated => {OURS}")], &old);
        assert_eq!(requirement(&old).as_deref(), Some(OURS));
        assert!(can_change(&old));
        // Any app that isn't this user's own.
        let theirs = folder.0.join("theirs.app");
        std::os::unix::fs::symlink("/System/Applications/Calculator.app", &theirs).unwrap();
        assert!(!can_change(&theirs));
        fs::remove_file(theirs).unwrap();
        sh("/bin/chmod", &["555"], &folder.0);
        let can = can_change(&old);
        sh("/bin/chmod", &["755"], &folder.0);
        assert!(!can);
        assert_eq!(names(&folder.0), ["Calvio.app"]);
    }
}
