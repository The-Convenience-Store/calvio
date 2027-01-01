// Whether this app is current. The server answers /api/desktop-version with the newest version, the oldest it still
// signs in, and where to download the newest.

use serde_json::Value;

/// The one rule for a link the server sends that the app may open: https only.
pub fn web_link(url: &str) -> bool {
    url.starts_with("https://")
}

#[derive(Debug, PartialEq)]
pub enum Standing {
    Current,
    /// A newer one is out. The address is empty until there is a download page.
    Newer(String),
    /// The server no longer signs this one in.
    TooOld(String),
}

/// An answer the app can't read counts as current: a server from before this check, or one that is down, must not lock anyone out.
pub fn standing(mine: &str, reply: &Value) -> Standing {
    let is_older_than = |key: &str| reply[key].as_str().is_some_and(|other| older(mine, other));
    let page = reply["download"].as_str().filter(|u| web_link(u)).unwrap_or_default().to_string();
    if is_older_than("minimum") {
        Standing::TooOld(page)
    } else if is_older_than("latest") {
        Standing::Newer(page)
    } else {
        Standing::Current
    }
}

/// False too when either isn't a version.
pub fn older(mine: &str, other: &str) -> bool {
    matches!((parts(mine), parts(other)), (Some(a), Some(b)) if a < b)
}

fn parts(version: &str) -> Option<[u32; 3]> {
    let n: Vec<u32> = version.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    n.try_into().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn knows_when_it_is_old_or_too_old() {
        let page = "https://book.example/download";
        let at = |mine: &str| standing(mine, &json!({ "latest": "1.10.0", "minimum": "1.2.0", "download": page }));
        assert_eq!(at("1.10.0"), Standing::Current);
        assert_eq!(at("2.0.0"), Standing::Current, "a server that is behind the app");
        assert_eq!(at("1.9.9"), Standing::Newer(page.into()), "compared as numbers");
        assert_eq!(at("1.2.0"), Standing::Newer(page.into()));
        assert_eq!(at("1.1.9"), Standing::TooOld(page.into()));
    }

    #[test]
    fn a_server_that_says_nothing_useful_locks_no_one_out() {
        for reply in [json!(null), json!({}), json!({ "minimum": "soon" }), json!({ "minimum": 9 }), json!({ "minimum": "9" })] {
            assert_eq!(standing("0.1.0", &reply), Standing::Current, "{reply}");
        }
        let odd = json!({ "minimum": "9.0.0", "download": "file:///x" });
        assert_eq!(standing("0.1.0", &odd), Standing::TooOld(String::new()));
        let plain = json!({ "latest": "9.0.0", "download": "http://book.example/download" });
        assert_eq!(standing("0.1.0", &plain), Standing::Newer(String::new()));
    }
}
