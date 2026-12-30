//! Decline and Move.

use gpui::{Div, Entity, FontWeight, Role, ScrollHandle, div, prelude::*, px, rgb, rgba};

use crate::{
    actions,
    model::{self, Profile},
    today::{Act, OnAct, muted},
    ui::{
        input::TextInput,
        parts::{Kind, button},
        theme::Palette,
    },
};

pub enum Dialog {
    Decline {
        id: String,
        guest: String,
        told: bool,
        reason: Entity<TextInput>,
    },
    Move {
        id: String,
        /// "Design review with Robin Guest"
        what: String,
        start: i64,
        me: Profile,
        told: bool,
        /// None while they're being read.
        times: Option<Result<Vec<i64>, ()>>,
        pick: Option<i64>,
        scroll: ScrollHandle,
    },
}

/// The web's words for a guest the server can't write to.
const OFF: &str = "Emails are off, so let them know yourself.";

impl Dialog {
    pub fn title(&self) -> String {
        match self {
            Dialog::Decline { guest, .. } => format!("Decline the request from {guest}?"),
            Dialog::Move { what, .. } => format!("Move {what}"),
        }
    }
}

pub fn frame(title: String, line: String, colours: Palette) -> Div {
    div()
        .w(px(380.))
        .max_h(gpui::relative(0.9))
        .flex()
        .flex_col()
        .gap(px(12.))
        .p(px(20.))
        .rounded(px(10.))
        .border_1()
        .border_color(rgb(colours.border))
        .bg(rgb(colours.card))
        .child(div().text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).child(title))
        .child(muted(line.into(), 14., colours))
}

/// Over the whole window, keeping clicks off the page behind.
pub fn scrim(panel: impl IntoElement) -> Div {
    div().absolute().inset_0().occlude().flex().items_center().justify_center().bg(rgba(0x0000_0059)).child(panel)
}

/// The dialog over its scrim.
pub fn render(dialog: &Dialog, colours: Palette, on: &OnAct) -> Div {
    let act = |what: Act| {
        let on = on.clone();
        move |_: &gpui::ClickEvent, window: &mut gpui::Window, cx: &mut gpui::App| on(what.clone(), window, cx)
    };
    let foot = |keep: &'static str, go: &'static str, kind: Kind, send: Act, ready: bool| {
        div()
            .flex()
            .justify_end()
            .gap(px(8.))
            .child(button("keep", keep, Kind::Ghost, false, None, colours, act(Act::Dismiss)))
            .child(button("go", go, kind, false, None, colours, act(send)).when(!ready, |this| this.opacity(0.5)))
    };
    let panel = match dialog {
        Dialog::Decline { guest, told, reason, .. } => frame(
            dialog.title(),
            if *told { format!("The time opens up again, and {guest} is told.") } else { format!("The time opens up again. {OFF}") },
            colours,
        )
        .child(div().text_size(px(12.)).font_weight(FontWeight::MEDIUM).child("Reason"))
        .child(reason.clone())
        .child(foot("Keep request", "Decline", Kind::Destructive, Act::SendDecline, true)),
        Dialog::Move { start, me, told, times, pick, scroll, .. } => {
            let when = |at| format!("{}, {}", model::day(at, me), model::time(at, me));
            let tail = if *told { "Their calendar invite moves too." } else { OFF };
            let panel = frame(dialog.title(), format!("Now {}. {tail}", when(*start)), colours);
            let body = match times {
                None => muted("Loading".into(), 12., colours).into_any_element(),
                Some(Err(())) => muted(actions::NOT_READ.into(), 12., colours).into_any_element(),
                Some(Ok(times)) if times.is_empty() => muted("No open times in these weeks.".into(), 12., colours).into_any_element(),
                Some(Ok(times)) => {
                    let mut days: Vec<(String, Vec<i64>)> = Vec::new();
                    for &at in times {
                        let day = model::day(at, me);
                        match days.last_mut() {
                            Some((last, list)) if *last == day => list.push(at),
                            _ => days.push((day, vec![at])),
                        }
                    }
                    div()
                        .id("times")
                        .role(Role::Group)
                        .aria_label("Free times")
                        .track_scroll(scroll)
                        .overflow_y_scroll()
                        .max_h(px(260.))
                        .flex()
                        .flex_col()
                        .gap(px(8.))
                        .children(days.into_iter().map(|(day, list)| {
                            div().flex().flex_col().gap(px(8.)).child(div().font_weight(FontWeight::MEDIUM).child(day.clone())).child(
                                div().flex().flex_wrap().gap(px(8.)).children(list.into_iter().map(|at| {
                                    let kind = if *pick == Some(at) { Kind::Primary } else { Kind::Outline };
                                    button(("time", at.cast_unsigned()), model::time(at, me), kind, false, None, colours, act(Act::Pick(at)))
                                        .aria_label(format!("{day}, {}", model::time(at, me)))
                                })),
                            )
                        }))
                        .into_any_element()
                }
            };
            panel.child(body).children(pick.map(|at| muted(format!("Move to {}", when(at)).into(), 12., colours))).child(foot(
                "Cancel",
                "Move booking",
                Kind::Primary,
                Act::SendMove,
                pick.is_some(),
            ))
        }
    };
    scrim(panel)
}
