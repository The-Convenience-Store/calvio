//! What the event type editor holds and sends, with the rules of `EventForm` in apps/web/events/EventTypes.tsx. Nothing is drawn here.

use serde_json::{Map, Value, json};

use super::editor::lines::{kept, plain};

/// The most lengths the server takes.
pub const MOST: usize = 8;

/// The places in the order they're shown, with their names.
pub const PLACES: [(&str, &str); 6] = [
    ("google_meet", "Google Meet"),
    ("zoom", "Zoom"),
    ("teams", "Microsoft Teams"),
    ("phone", "Phone call"),
    ("in_person", "In person"),
    ("link", "Your own link"),
];

#[derive(Debug, Clone, PartialEq)]
pub struct Draft {
    pub title: String,
    pub slug: String,
    pub description: String,
    /// Minutes, the usual one first.
    pub lengths: Vec<i64>,
    /// As the server keeps them, the usual one first.
    pub places: Vec<Value>,
    /// Limits and the other settings that open from a line, under the server's own names.
    pub more: Map<String, Value>,
}

impl Draft {
    pub fn new() -> Self {
        Self { title: String::new(), slug: String::new(), description: String::new(), lengths: vec![30], places: Vec::new(), more: plain() }
    }

    /// From a row of `list_event_types`.
    pub fn of(row: &Value) -> Self {
        let text = |key: &str| row[key].as_str().unwrap_or_default().to_string();
        let several = row["lengths"].as_array().map(|all| all.iter().filter_map(|l| l["minutes"].as_i64()).collect::<Vec<_>>());
        let one = || row["location"].as_object().filter(|l| l.get("kind").is_some_and(|k| k != "none")).map(|l| Value::from(l.clone()));
        Self {
            title: text("title"),
            slug: text("slug"),
            description: text("description"),
            lengths: several.filter(|all| !all.is_empty()).unwrap_or_else(|| vec![row["minutes"].as_i64().unwrap_or(30)]),
            places: row["places"].as_array().cloned().unwrap_or_else(|| one().into_iter().collect()),
            more: kept(row),
        }
    }

    pub fn group(&self) -> bool {
        self.more["seats"].as_i64().is_some_and(|n| n > 1)
    }

    /// All of a run is booked at once for one guest, and guests can't move a request or a shared time.
    pub fn can_repeat(&self) -> bool {
        !self.group() && self.more["requires_approval"] != true
    }

    /// Hours before the start an unconfirmed booking is cancelled, while the time it's asked at still allows it.
    pub fn frees(&self) -> Option<i64> {
        let hours = self.more["release_hours"].as_i64()?;
        self.more["confirm_hours"].as_i64().filter(|confirm| hours <= confirm - 2).map(|_| hours)
    }

    /// The settings without those that another one rules out, as the web sends them.
    fn settled(&self) -> Map<String, Value> {
        let mut more = self.more.clone();
        if !self.can_repeat() {
            (more["repeats"], more["max_moves"]) = (Value::Null, Value::Null);
        }
        if self.group() {
            more["waitlist"] = false.into();
        }
        more["release_hours"] = self.frees().into();
        more
    }

    pub fn place(&self, kind: &str) -> Option<&Value> {
        self.places.iter().find(|p| p["kind"] == kind)
    }

    pub fn tick_length(&mut self, minutes: i64, on: bool) {
        self.lengths.retain(|n| *n != minutes);
        if on {
            self.lengths.push(minutes);
        }
    }

    /// `typed` is what was there before it was unticked, if anything.
    pub fn tick_place(&mut self, kind: &str, on: bool, typed: Option<Value>) {
        self.places.retain(|p| p["kind"] != kind);
        if on {
            self.places.push(typed.unwrap_or_else(|| if kind == "phone" { json!({ "kind": kind, "caller": "owner" }) } else { json!({ "kind": kind }) }));
        }
    }

    pub fn set_in_place(&mut self, kind: &str, key: &str, value: &str) {
        if let Some(place) = self.places.iter_mut().find(|p| p["kind"] == kind)
            && place[key].as_str().unwrap_or_default() != value
        {
            place[key] = value.into();
        }
    }

    /// What to send: everything for a new one, only what changed for `was`. So a setting this screen doesn't show is never written over.
    pub fn args(&self, was: Option<&Draft>) -> Result<Map<String, Value>, &'static str> {
        if self.title.trim().is_empty() {
            return Err("Add a title.");
        }
        // The server says the same, but calls the link a slug.
        let slug = self.slug.trim();
        if slug.is_empty() || slug.starts_with('-') || !slug.chars().all(|c| matches!(c, 'a'..='z' | '0'..='9' | '-')) {
            return Err("Use only lowercase letters, digits and dashes in the link.");
        }
        let usual = *self.lengths.first().ok_or("Choose at least one length.")?;
        let mut args = Map::new();
        if was.is_none_or(|w| w.title != self.title) {
            args.insert("title".into(), self.title.trim().into());
        }
        if was.is_none_or(|w| w.slug != self.slug) {
            args.insert("slug".into(), slug.into());
        }
        if was.is_none_or(|w| w.description != self.description) {
            args.insert("description".into(), self.description.clone().into());
        }
        if was.is_none_or(|w| w.lengths != self.lengths) {
            args.insert("minutes".into(), usual.into());
            args.insert("lengths".into(), self.lengths.iter().map(|n| json!({ "minutes": n })).collect());
        }
        if was.is_none_or(|w| w.places != self.places) {
            args.insert("location".into(), self.places.clone().into());
        }
        // A new one starts as the server would make it, so only what differs is sent for it too.
        let before = was.map_or_else(plain, |w| w.more.clone());
        args.extend(self.settled().into_iter().filter(|(key, value)| before[key] != *value));
        Ok(args)
    }
}

/// The link a title suggests: "Intro call" is "intro-call".
pub fn slug_of(title: &str) -> String {
    let dashed: String = title.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    dashed.split('-').filter(|part| !part.is_empty()).collect::<Vec<_>>().join("-").chars().take(40).collect()
}

/// A length typed by hand, which the server takes from 5 minutes to 8 hours.
pub fn minutes(typed: &str) -> Option<i64> {
    typed.trim().parse().ok().filter(|n| (5..=480).contains(n))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row() -> Value {
        json!({ "id": "1", "title": "Design review", "slug": "design-review", "minutes": 30, "description": null,
            "lengths": [{ "minutes": 30 }, { "minutes": 60 }], "places": [{ "kind": "google_meet" }, { "kind": "phone", "caller": "owner" }], "buffer_after": 10 })
    }

    #[test]
    fn saving_sends_only_what_changed() {
        let was = Draft::of(&row());
        let mut now = was.clone();
        assert_eq!(now.args(Some(&was)), Ok(Map::new()));
        now.title = " Review ".into();
        now.tick_length(30, false);
        now.more["buffer_after"] = json!(0);
        assert_eq!(Value::from(now.args(Some(&was)).unwrap()), json!({ "title": "Review", "buffer_after": 0, "minutes": 60, "lengths": [{ "minutes": 60 }] }));
    }

    #[test]
    fn what_another_setting_rules_out_is_turned_off() {
        let mut was = Draft::of(&row());
        was.more["repeats"] = json!({ "every": [1], "max": 4 });
        was.more["waitlist"] = json!(true);
        let mut now = was.clone();
        now.more["seats"] = json!(5);
        assert_eq!(Value::from(now.args(Some(&was)).unwrap()), json!({ "repeats": null, "seats": 5, "waitlist": false }));
        let mut asks = was.clone();
        (asks.more["confirm_hours"], asks.more["release_hours"]) = (json!(24), json!(12));
        assert_eq!(asks.frees(), Some(12));
        asks.more["confirm_hours"] = json!(4);
        assert_eq!(Value::from(asks.args(Some(&was)).unwrap()), json!({ "confirm_hours": 4 }));
    }

    #[test]
    fn a_new_one_sends_everything_and_needs_a_length() {
        let mut new = Draft::new();
        new.title = "Intro call".into();
        new.slug = slug_of(&new.title);
        new.tick_place("phone", true, None);
        let all = json!({ "title": "Intro call", "slug": "intro-call", "description": "", "minutes": 30, "lengths": [{ "minutes": 30 }],
            "location": [{ "kind": "phone", "caller": "owner" }] });
        assert_eq!(Value::from(new.args(None).unwrap()), all);
        new.tick_length(30, false);
        assert_eq!(new.args(None), Err("Choose at least one length."));
    }

    #[test]
    fn a_missing_title_or_a_bad_link_is_said_in_plain_words() {
        let mut new = Draft::new();
        assert_eq!(new.args(None), Err("Add a title."));
        new.title = "Intro".into();
        for bad in ["", "Bad Link!", "-intro", "émile"] {
            new.slug = bad.into();
            assert_eq!(new.args(None), Err("Use only lowercase letters, digits and dashes in the link."), "{bad}");
        }
        new.slug = "intro-2".into();
        assert!(new.args(None).is_ok());
    }

    #[test]
    fn one_length_and_one_place_are_read_too() {
        let one = Draft::of(&json!({ "title": "Call", "slug": "call", "minutes": 45, "lengths": null, "location": { "kind": "zoom" } }));
        assert_eq!((one.lengths, one.places), (vec![45], vec![json!({ "kind": "zoom" })]));
        assert_eq!(Draft::of(&json!({ "minutes": 45, "location": { "kind": "none" } })).places, Vec::<Value>::new());
    }

    #[test]
    fn what_was_typed_for_a_place_stays_with_it() {
        let mut draft = Draft::new();
        draft.tick_place("in_person", true, None);
        draft.set_in_place("in_person", "address", "1 High Street");
        draft.set_in_place("link", "url", "https://example.com");
        let typed = draft.place("in_person").cloned();
        draft.tick_place("in_person", false, None);
        assert_eq!(draft.places, Vec::<Value>::new());
        draft.tick_place("in_person", true, typed);
        assert_eq!(draft.places, vec![json!({ "kind": "in_person", "address": "1 High Street" })]);
    }

    #[test]
    fn links_and_lengths_are_what_the_server_takes() {
        assert_eq!(slug_of("  Intro: call & chat!"), "intro-call-chat");
        assert_eq!(slug_of(&"a".repeat(60)).len(), 40);
        assert_eq!([minutes(" 25 "), minutes("4"), minutes("481"), minutes("half")], [Some(25), None, None, None]);
    }
}
