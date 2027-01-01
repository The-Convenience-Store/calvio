//! The first setup. The owner's link is made for them right after they sign in, so "Your link is ready" is the first
//! thing they see. The same tools and words as `apps/web/auth/Welcome.tsx`.

use std::sync::{Arc, LazyLock};

use gpui::{AnyElement, App, ClickEvent, FontWeight, Image, ImageFormat, Role, SharedString, Window, div, img, prelude::*, px, rgb};
use serde_json::{Value, json};

use crate::{
    model::clean,
    screen::Page,
    server::{Fail, Session, call},
    today::{Act, OnAct, muted},
    ui::{
        parts::{CHECK, COPY, Kind, button, display, icon},
        theme::Palette,
    },
};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Calendar {
    /// This server has no Google Calendar to connect, or couldn't say.
    #[default]
    Unknown,
    Ready,
    Connected,
}

/// Set while the first setup isn't finished.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct First {
    /// What guests can book, known only when this app just made the link.
    pub made: Option<String>,
    pub calendar: Calendar,
}

/// How far the owner is, from the answer to `get_profile`: 0 no link yet, 1 a link, 2 done. A server that doesn't say is done.
pub fn step(profile: &Value) -> u64 {
    profile["result"]["setup_step"].as_u64().unwrap_or(2)
}

/// This Mac's timezone, such as "Asia/Kolkata".
fn mac_zone() -> Option<String> {
    let at = std::fs::read_link("/etc/localtime").ok()?;
    at.to_str()?.split_once("zoneinfo/").map(|(_, zone)| zone.to_string())
}

/// UTC is what a new account starts with, so only then is this Mac's own zone the better guess.
fn zone_to_send(profile: &Value, mac: Option<String>) -> Option<String> {
    mac.filter(|_| matches!(profile["result"]["timezone"].as_str(), None | Some("UTC")))
}

/// Makes the link, and says what guests can book with it. None: it was made meanwhile, such as in the browser.
pub fn make(session: &Session, profile: &Value) -> Result<Option<String>, Fail> {
    let args = zone_to_send(profile, mac_zone()).map_or_else(|| json!({}), |zone| json!({ "timezone": zone }));
    match call(session, "quick_start", &args) {
        Ok(reply) => Ok(offer(&reply["result"])),
        Err(Fail::Said(_)) => Ok(None),
        Err(fail) => Err(fail),
    }
}

/// "Guests can book a 30 minute meeting, Monday to Friday, 9 to 5, Kolkata time."
fn offer(made: &Value) -> Option<String> {
    let text = |key: &str| made[key].as_str().map(clean).filter(|t| !t.is_empty());
    let (what, hours, zone) = (text("event_type")?, text("hours")?, text("timezone")?);
    let place = zone.rsplit('/').next().unwrap_or(&zone).replace('_', " ");
    Some(format!("Guests can book a {}, {hours}, {place} time.", what.to_lowercase()))
}

pub fn calendar(session: &Session) -> Calendar {
    call(session, "list_calendars", &json!({})).map_or(Calendar::Unknown, |reply| calendar_in(&reply["result"]))
}

fn calendar_in(answer: &Value) -> Calendar {
    let on = answer["calendars"].as_array().is_some_and(|all| all.iter().any(|c| c["provider"] == "google" && c["needs_reconnect"] != true));
    match (on, answer["can_connect"]["google"] == true) {
        (true, _) => Calendar::Connected,
        (false, true) => Calendar::Ready,
        (false, false) => Calendar::Unknown,
    }
}

pub fn finish(session: &Session) -> Result<(), Fail> {
    call(session, "finish_setup", &json!({})).map(|_| ())
}

static GOOGLE_CALENDAR: LazyLock<Arc<Image>> =
    LazyLock::new(|| Arc::new(Image::from_bytes(ImageFormat::Svg, include_bytes!("../ui/assets/google-calendar.svg").to_vec())));

pub fn render(first: &First, link: Option<&SharedString>, colours: Palette, on: &OnAct) -> AnyElement {
    let act = |what: Act| {
        let on = on.clone();
        move |_: &ClickEvent, window: &mut Window, cx: &mut App| on(what.clone(), window, cx)
    };
    let quiet = |id: &'static str, words: &'static str, what: Act| {
        div()
            .id(id)
            .role(Role::Button)
            .aria_label(words)
            .tab_index(0)
            .px(px(4.))
            .rounded(px(4.))
            .border_1()
            .border_color(gpui::transparent_black())
            .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
            .cursor_pointer()
            .underline()
            .text_color(rgb(colours.muted_foreground))
            .hover(move |this| this.text_color(rgb(colours.foreground)))
            .on_click(act(what))
            .child(words)
    };
    let about = first.made.clone().unwrap_or_else(|| "Send it to anyone who wants to meet.".into());
    let calendar = match first.calendar {
        Calendar::Unknown => None,
        Calendar::Connected => {
            Some(div().flex().items_center().justify_center().gap(px(8.)).child(icon(CHECK, 16., colours.primary)).child("Google Calendar is connected"))
        }
        Calendar::Ready => Some(
            div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(
                    button("calendar", "Connect Google Calendar", Kind::Outline, true, None, colours, act(Act::ConnectCalendar))
                        .w_full()
                        .flex_row_reverse()
                        .child(img(GOOGLE_CALENDAR.clone()).size(px(20.)).flex_shrink_0()),
                )
                .child("Until you connect it, guests can book over your other meetings."),
        ),
    };
    div()
        .size_full()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .child(
            div()
                .w(px(420.))
                .flex()
                .flex_col()
                .gap(px(12.))
                .text_center()
                .child(div().id("first").role(Role::Heading).aria_label(format!("Your link is ready. {about}")).child(display("Your link is ready", 28.)))
                .child(muted(about.into(), 14., colours))
                .children(first.made.is_some().then(|| div().flex().justify_center().child(quiet("change", "Change", Act::EndSetup(Page::Hours)))))
                .children(link.map(|link| {
                    let bare = link.strip_prefix("https://").or_else(|| link.strip_prefix("http://")).unwrap_or(link).to_string();
                    div()
                        .p(px(12.))
                        .rounded(px(6.))
                        .border_1()
                        .border_color(rgb(colours.border))
                        .bg(rgb(colours.card))
                        .font_weight(FontWeight::MEDIUM)
                        .truncate()
                        .child(bare)
                }))
                .children(
                    link.map(|link| button("copy-link", "Copy link", Kind::Primary, true, Some(COPY), colours, act(Act::CopyLink(link.clone()))).w_full()),
                )
                .children(calendar.map(|calendar| calendar.mt(px(8.)).pt(px(20.)).border_t_1().border_color(rgb(colours.border))))
                .child(div().pt(px(12.)).flex().justify_center().child(quiet("to-today", "Go to Today", Act::EndSetup(Page::Today)))),
        )
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_server_that_says_so_starts_the_setup() {
        assert_eq!(step(&json!({ "result": { "setup_step": 0 } })), 0);
        assert_eq!(step(&json!({ "result": { "setup_step": 1 } })), 1);
        assert_eq!(step(&json!({ "result": {} })), 2, "an older server");
    }

    #[test]
    fn a_zone_the_owner_picked_is_never_replaced() {
        let mac = || Some("Asia/Kolkata".to_string());
        assert_eq!(zone_to_send(&json!({ "result": { "timezone": "UTC" } }), mac()), mac());
        assert_eq!(zone_to_send(&json!({ "result": { "timezone": "Europe/Paris" } }), mac()), None);
        assert_eq!(zone_to_send(&json!({ "result": { "timezone": "UTC" } }), None), None);
    }

    #[test]
    fn it_says_what_guests_can_book() {
        let made = json!({ "event_type": "30 minute meeting", "hours": "Monday to Friday, 9 to 5", "timezone": "America/New_York" });
        assert_eq!(offer(&made).as_deref(), Some("Guests can book a 30 minute meeting, Monday to Friday, 9 to 5, New York time."));
        assert_eq!(offer(&json!({})), None);
    }

    #[test]
    fn a_calendar_is_offered_only_where_it_can_be_connected() {
        let answer = |can: bool, calendars: Value| calendar_in(&json!({ "can_connect": { "google": can }, "calendars": calendars }));
        assert_eq!(answer(false, json!([])), Calendar::Unknown);
        assert_eq!(answer(true, json!([])), Calendar::Ready);
        assert_eq!(answer(true, json!([{ "provider": "google" }])), Calendar::Connected);
        assert_eq!(answer(true, json!([{ "provider": "google", "needs_reconnect": true }])), Calendar::Ready);
        assert_eq!(answer(true, json!([{ "provider": "outlook" }])), Calendar::Ready);
    }
}
