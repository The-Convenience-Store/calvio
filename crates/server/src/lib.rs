//! The server's areas that run in Rust. TypeScript checks who asks, hands over the database and passes plain values.
//! Bookings, calendars and sign-in don't belong in here: a panic stops this whole part, and may never stop those.

// Every number here comes from JavaScript or goes back to it, and is far below the 2^53 both hold exactly.
#![allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]

mod d1;
mod insights;
mod visits;

use serde::{Serialize, de::DeserializeOwned};
use slots::ics::{civil_from_days, days_from_civil};
use slots::{DAY, Zone};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(raw_module = "../slots/slots.ts")]
extern "C" {
    #[wasm_bindgen(js_name = tzOffset, catch)]
    fn tz_offset(ms: f64, tz: &JsValue) -> Result<f64, JsValue>;
}

#[wasm_bindgen(raw_module = "../bookings/booking.ts")]
extern "C" {
    /// Refuses with these words, as the TypeScript areas do.
    #[wasm_bindgen(catch)]
    fn need(ok: bool, msg: &str, status: u16) -> Result<(), JsValue>;
}

#[wasm_bindgen(raw_module = "./engine.ts")]
extern "C" {
    fn crashed(why: &str);
}

/// After a panic nothing in here can be trusted, and a request waiting on it would hang. `engine.ts` is told, so it can fail those and start again.
#[wasm_bindgen(start)]
fn start() {
    std::panic::set_hook(Box::new(|info| crashed(&info.to_string())));
}

/// The zone's name stays a JavaScript string, so it isn't copied for every row.
struct Tz(JsValue);
impl Tz {
    /// Refuses a zone that doesn't exist, which `offset` takes for UTC.
    fn known(&self, ms: i64) -> Result<(), JsValue> {
        tz_offset(ms as f64, &self.0).map(|_| ())
    }
}
impl Zone for Tz {
    fn offset(&self, ms: i64) -> i64 {
        tz_offset(ms as f64, &self.0).unwrap_or(0.0) as i64
    }
}

fn iso_day(ms: i64) -> String {
    let (y, m, d) = civil_from_days(ms.div_euclid(DAY));
    if y < 0 {
        // The first ten letters of JavaScript's date, which has six digits for such a year.
        return format!("-{:06}-{m:02}", -y);
    }
    format!("{y:04}-{m:02}-{d:02}")
}

/// A date like 2027-01-31 that exists, as UTC midnight.
fn read_day(s: &str) -> Option<i64> {
    let shaped = s.len() == 10 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 4 | 7) { b == b'-' } else { b.is_ascii_digit() });
    if !shaped {
        return None;
    }
    let (y, m, d) = (s[..4].parse().ok()?, s[5..7].parse().ok()?, s[8..].parse().ok()?);
    let day = (1..=12).contains(&m).then(|| days_from_civil(y, m, d))?;
    (civil_from_days(day) == (y, m, d)).then_some(day * DAY)
}

thread_local! {
    /// Making one is slow, so it's kept.
    static ORDER: js_sys::Function = js_sys::Intl::Collator::new(&js_sys::Array::new(), &js_sys::Object::new()).compare();
}

/// The most first, and as many by name. Names go by the language's rules, which only JavaScript has here, so each crosses to it once.
fn most_first<T>(list: Vec<T>, of: impl Fn(&T) -> (i64, &str)) -> Vec<T> {
    let by_name = |a: &JsValue, b: &JsValue| ORDER.with(|o| o.call2(&JsValue::NULL, a, b)).ok().and_then(|o| o.as_f64()).unwrap_or(0.0);
    let mut keyed: Vec<_> = list
        .into_iter()
        .map(|t| {
            let (n, name) = of(&t);
            (n, JsValue::from_str(name), t)
        })
        .collect();
    keyed.sort_by(|(n, a, _), (m, b, _)| m.cmp(n).then_with(|| by_name(a, b).total_cmp(&0.0)));
    keyed.into_iter().map(|(.., t)| t).collect()
}

fn failed(e: &serde_json::Error) -> JsValue {
    JsError::new(&e.to_string()).into()
}

fn json<T: Serialize>(v: &T) -> Result<String, JsValue> {
    serde_json::to_string(v).map_err(|e| failed(&e))
}

fn parse<T: DeserializeOwned>(text: &str) -> Result<T, JsValue> {
    serde_json::from_str(text).map_err(|e| failed(&e))
}

#[cfg(test)]
mod tests {
    use super::{DAY, iso_day, read_day};

    #[test]
    fn a_date_is_read_only_if_it_exists() {
        for (day, ms) in [("1970-01-01", 0), ("2024-02-29", 19_782 * DAY), ("2027-12-31", 21_183 * DAY)] {
            assert_eq!(read_day(day), Some(ms));
            assert_eq!(iso_day(ms), day);
        }
        assert_eq!(iso_day(-719_529 * DAY), "-000001-12");
        for bad in ["", "2027-02-29", "2027-13-01", "2027-00-10", "2027-01-00", "2027-1-1", "2027/01/01", "+027-01-01", "２０２７-01"] {
            assert_eq!(read_day(bad), None, "{bad}");
        }
    }
}
