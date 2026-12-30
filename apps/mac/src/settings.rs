// What the Mac app's Settings screen reads and saves, with the tools and words of apps/web/account/Settings.tsx.
// `settings/view.rs` draws it.

use crate::model::{clean, clean_lines};
use crate::server::{Fail, Session, call};
use serde_json::{Map, Value, json};

mod view;
pub use view::{BUILT, View};

pub const HANDLE_HINT: &str = "Your booking links start with this. Old links keep working if you change it.";
pub const EMAIL_HINT: &str = "Booking emails to you go here.";
/// Each choice with whether it is the 24 hour one.
pub const TIME_CHOICES: [(&str, bool); 2] = [("12 hour, like 2:30 PM", false), ("24 hour, like 14:30", true)];
pub const OWN_LANGUAGE: &str = "Each guest's own";

pub fn reminder_line(emails_on: bool) -> &'static str {
    if emails_on {
        "Emails go to guests before they meet you."
    } else {
        "Emails are off on this server, so nothing is sent. See the self-hosting guide to turn them on."
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    pub name: String,
    pub email: String,
    pub handle: String,
    pub welcome: String,
    pub timezone: String,
    pub time_24h: bool,
    pub remind_day: bool,
    pub remind_hour: bool,
    pub guest_lang: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Read {
    pub settings: Settings,
    pub emails_on: bool,
    /// Code and name.
    pub languages: Vec<(String, String)>,
}

pub fn read(session: &Session) -> Result<Read, Fail> {
    let reply = call(session, "get_profile", &json!({}))?;
    let p = reply.get("result").ok_or(Fail::Away)?;
    let settings = profile(p)?;
    let languages = p.get("guest_langs").and_then(Value::as_array).into_iter().flatten();
    let languages = languages.filter_map(|l| Some((clean(l.get("code")?.as_str()?), clean(l.get("name")?.as_str()?)))).collect();
    Ok(Read { settings, emails_on: p.get("emails").and_then(Value::as_str) == Some("on"), languages })
}

/// The saved fields of a profile, from a read or from a save's reply.
fn profile(p: &Value) -> Result<Settings, Fail> {
    let text = |key: &str| p.get(key).and_then(Value::as_str).map(clean);
    // An empty box for one of these could be saved over the real value.
    let needed = |key: &str| text(key).filter(|t| !t.is_empty()).ok_or(Fail::Away);
    let flag = |key: &str| p.get(key).is_some_and(|v| v.as_bool() == Some(true) || v.as_u64() == Some(1));
    Ok(Settings {
        name: needed("name")?,
        email: text("email").unwrap_or_default(),
        handle: needed("handle")?,
        welcome: p.get("welcome").and_then(Value::as_str).map(clean_lines).unwrap_or_default(),
        timezone: needed("timezone")?,
        time_24h: text("time_format").as_deref() == Some("24h"),
        remind_day: flag("remind_24h"),
        remind_hour: flag("remind_1h"),
        guest_lang: text("guest_lang"),
    })
}

/// Only what the person changed, so a save never writes back something changed elsewhere since it was read.
fn changes(before: &Settings, after: &Settings) -> Map<String, Value> {
    let format = |s: &Settings| if s.time_24h { "24h" } else { "12h" };
    [
        ("name", before.name != after.name, json!(after.name)),
        ("email", before.email != after.email, json!(after.email)),
        ("handle", before.handle != after.handle, json!(after.handle)),
        ("welcome", before.welcome != after.welcome, json!(after.welcome)),
        ("timezone", before.timezone != after.timezone, json!(after.timezone)),
        ("time_format", before.time_24h != after.time_24h, json!(format(after))),
        ("remind_24h", before.remind_day != after.remind_day, json!(after.remind_day)),
        ("remind_1h", before.remind_hour != after.remind_hour, json!(after.remind_hour)),
        ("guest_lang", before.guest_lang != after.guest_lang, json!(after.guest_lang)),
    ]
    .into_iter()
    .filter(|(_, changed, _)| *changed)
    .map(|(key, _, value)| (key.to_string(), value))
    .collect()
}

/// Gives what the server now holds, to compare the next save with. After `Away` the save may have landed, so read again before saving.
pub fn save(session: &Session, before: &Settings, after: &Settings) -> Result<(Settings, String), Fail> {
    let changed = changes(before, after);
    if changed.is_empty() {
        return Ok((after.clone(), "Settings saved".into()));
    }
    let reply = call(session, "update_profile", &Value::Object(changed))?;
    let saved = profile(reply.get("result").ok_or(Fail::Away)?)?;
    if saved.handle == before.handle {
        return Ok((saved, "Settings saved".into()));
    }
    let server = session.server();
    let host = server.strip_prefix("https://").or_else(|| server.strip_prefix("http://")).unwrap_or(server);
    let words = format!("Saved. Your links now start with {host}/{}", saved.handle);
    Ok((saved, words))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::one_answer;

    fn answers(status: &'static str, body: &'static str) -> Session {
        Session::new(&one_answer(status, body), &"a".repeat(43)).unwrap()
    }

    /// Nothing listens there, so anything sent comes back as `Away`.
    fn nobody() -> Session {
        Session::new("http://127.0.0.1:1", &"a".repeat(43)).unwrap()
    }

    fn maya() -> Settings {
        Settings {
            name: "Maya Example".into(),
            email: "maya@example.com".into(),
            handle: "maya".into(),
            welcome: "Hello\nPick a time".into(),
            timezone: "Europe/London".into(),
            time_24h: false,
            remind_day: true,
            remind_hour: false,
            guest_lang: Some("de".into()),
        }
    }

    #[test]
    fn a_full_profile_is_read() {
        let body = r#"{"result":{"name":"Maya Example","handle":"maya","email":"maya@example.com","welcome":"Hello\nPick a time","timezone":"Europe/London",
            "time_format":"24h","remind_24h":true,"remind_1h":false,"emails":"on","guest_lang":"de","guest_langs":[{"code":"de","name":"Deutsch"}]}}"#;
        let got = read(&answers("200 OK", body)).unwrap();
        assert_eq!(got.settings, Settings { time_24h: true, ..maya() });
        assert!(got.emails_on);
        assert_eq!(got.languages, vec![("de".to_string(), "Deutsch".to_string())]);
    }

    #[test]
    fn nulls_are_empty_and_reminders_may_be_numbers() {
        let body = r#"{"result":{"name":"Maya","handle":"maya","email":null,"welcome":null,"timezone":"UTC",
            "time_format":"12h","remind_24h":1,"remind_1h":0,"emails":"off","guest_lang":null}}"#;
        let got = read(&answers("200 OK", body)).unwrap();
        let s = got.settings;
        assert_eq!((s.email.as_str(), s.welcome.as_str(), s.guest_lang, s.time_24h, s.remind_day, s.remind_hour), ("", "", None, false, true, false));
        assert!(!got.emails_on && got.languages.is_empty());
    }

    #[test]
    fn a_missing_name_handle_or_timezone_is_no_profile() {
        for body in [
            r#"{"result":{"handle":"maya","timezone":"UTC"}}"#,
            r#"{"result":{"name":"Maya","timezone":"UTC"}}"#,
            r#"{"result":{"name":"Maya","handle":"maya"}}"#,
            r#"{"result":{"name":"","handle":"maya","timezone":"UTC"}}"#,
        ] {
            assert_eq!(read(&answers("200 OK", body)), Err(Fail::Away), "{body}");
        }
    }

    #[test]
    fn only_the_changed_fields_are_sent() {
        let before = maya();
        assert!(changes(&before, &before.clone()).is_empty());
        // One at a time, so a field compared by another field's value shows.
        for (after, sent) in [
            (Settings { name: "M".into(), ..maya() }, json!({ "name": "M" })),
            (Settings { email: String::new(), ..maya() }, json!({ "email": "" })),
            (Settings { handle: "m-e".into(), ..maya() }, json!({ "handle": "m-e" })),
            (Settings { welcome: String::new(), ..maya() }, json!({ "welcome": "" })),
            (Settings { timezone: "UTC".into(), ..maya() }, json!({ "timezone": "UTC" })),
            (Settings { time_24h: true, ..maya() }, json!({ "time_format": "24h" })),
            (Settings { remind_day: false, ..maya() }, json!({ "remind_24h": false })),
            (Settings { remind_hour: true, ..maya() }, json!({ "remind_1h": true })),
            (Settings { guest_lang: None, ..maya() }, json!({ "guest_lang": null })),
        ] {
            assert_eq!(Value::Object(changes(&before, &after)), sent);
        }
        let all = Settings {
            name: "M".into(),
            email: String::new(),
            handle: "m-e".into(),
            welcome: String::new(),
            timezone: "UTC".into(),
            time_24h: true,
            remind_day: false,
            remind_hour: true,
            guest_lang: None,
        };
        let sent = json!({ "name": "M", "email": "", "handle": "m-e", "welcome": "", "timezone": "UTC", "time_format": "24h",
            "remind_24h": false, "remind_1h": true, "guest_lang": null });
        assert_eq!(Value::Object(changes(&before, &all)), sent);
    }

    #[test]
    fn nothing_changed_sends_nothing() {
        assert_eq!(save(&nobody(), &maya(), &maya()), Ok((maya(), "Settings saved".into())));
        // With something to send, no answer is not a save.
        assert_eq!(save(&nobody(), &maya(), &Settings { remind_hour: true, ..maya() }), Err(Fail::Away));
    }

    #[test]
    fn a_save_gives_back_what_the_server_holds_and_a_new_handle_says_where_the_links_are() {
        let body = r#"{"result":{"name":"Maya","handle":"maya","timezone":"UTC"}}"#;
        let typed = Settings { name: "Maya ".into(), ..maya() };
        let (saved, words) = save(&answers("200 OK", body), &maya(), &typed).unwrap();
        assert_eq!((saved.name.as_str(), saved.timezone.as_str(), words.as_str()), ("Maya", "UTC", "Settings saved"));
        let session = answers("200 OK", r#"{"result":{"name":"Maya","handle":"maya-e","timezone":"UTC"}}"#);
        let host = session.server().trim_start_matches("http://").to_string();
        let moved = Settings { handle: "maya-e".into(), ..maya() };
        let (saved, words) = save(&session, &maya(), &moved).unwrap();
        assert_eq!((saved.handle.as_str(), words), ("maya-e", format!("Saved. Your links now start with {host}/maya-e")));
    }

    #[test]
    fn a_refused_save_gives_the_servers_words_and_a_strange_answer_is_not_done() {
        let after = Settings { handle: "taken".into(), ..maya() };
        let refused = answers("400 Bad Request", r#"{"error":"That handle is taken. Pick another."}"#);
        assert_eq!(save(&refused, &maya(), &after), Err(Fail::Said("That handle is taken. Pick another.".into())));
        for body in
            [r#"{"result":{"handle":"taken","timezone":"UTC"}}"#, r#"{"result":{"name":"Maya","timezone":"UTC"}}"#, r#"{"result":{"status":"needs confirm"}}"#]
        {
            assert_eq!(save(&answers("200 OK", body), &maya(), &after), Err(Fail::Away), "{body}");
        }
    }

    #[test]
    fn the_reminder_line_says_whether_emails_go() {
        assert_eq!(reminder_line(true), "Emails go to guests before they meet you.");
        assert!(reminder_line(false).starts_with("Emails are off on this server"));
    }
}
