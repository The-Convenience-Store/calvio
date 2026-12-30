// "Open at login": a launch agent in the owner's own Library, which macOS lists under Login Items. It is off until chosen.

use std::path::{Path, PathBuf};
use std::{fs, io};

fn file(home: &Path, id: &str) -> PathBuf {
    home.join("Library/LaunchAgents").join(format!("{id}.plist"))
}

pub fn is_on(home: &Path, id: &str) -> bool {
    file(home, id).exists()
}

/// Turns it on for the app at `exe`, or off. Called again at launch while on, so a moved app still opens.
pub fn set(home: &Path, id: &str, exe: &Path, on: bool) -> io::Result<()> {
    let file = file(home, id);
    if !on {
        return fs::remove_file(file).or_else(|e| if e.kind() == io::ErrorKind::NotFound { Ok(()) } else { Err(e) });
    }
    let exe = exe.to_str().ok_or(io::ErrorKind::InvalidInput)?.replace('&', "&amp;").replace('<', "&lt;");
    fs::create_dir_all(file.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    fs::write(
        file,
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>{id}</string>
<key>ProgramArguments</key><array><string>{exe}</string><string>--in-menu-bar</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>
"#
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn goes_on_follows_a_moved_app_and_goes_off() {
        let home = std::env::temp_dir().join(format!("calvio-login-{}", std::process::id()));
        let id = "example.app";
        assert!(!is_on(&home, id));
        set(&home, id, Path::new("/old/App"), true).unwrap();
        set(&home, id, Path::new("/Applications/A & <B>/App"), true).unwrap();
        let text = fs::read_to_string(file(&home, id)).unwrap();
        assert!(is_on(&home, id) && !text.contains("/old/"));
        assert!(text.contains("<string>/Applications/A &amp; &lt;B>/App</string>"));
        // The Mac's own reader has the last word on whether the file is well formed.
        if cfg!(target_os = "macos") {
            assert!(std::process::Command::new("plutil").arg("-lint").arg(file(&home, id)).status().unwrap().success());
        }
        set(&home, id, Path::new("/x"), false).unwrap();
        set(&home, id, Path::new("/x"), false).unwrap();
        assert!(!is_on(&home, id));
        fs::remove_dir_all(home).unwrap();
    }
}
