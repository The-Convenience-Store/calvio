//! The Settings screen: the booking page, time and reminders, saved with one button.
//! Account, calendars, assistants and the photo stay on the web for now.

use gpui::{Context, Div, Entity, FontWeight, IntoElement, Render, Role, SharedString, Stateful, Window, div, prelude::*, px, rgb};

use super::{OWN_LANGUAGE, Read, Settings, TIME_CHOICES, read, reminder_line, save};
use crate::{
    screen::{Host, Screen},
    server::Fail,
    ui::{
        input::TextInput,
        parts::{Kind, WARNING, button, disabled_button, display, notice},
        select::select,
        switch::switch,
        theme::{self, Palette},
    },
};

/// The side bar lists Settings once this is true.
pub const BUILT: bool = true;

/// The boxes a person types in.
struct Fields {
    name: Entity<TextInput>,
    handle: Entity<TextInput>,
    welcome: Entity<TextInput>,
    email: Entity<TextInput>,
    timezone: Entity<TextInput>,
}

/// Which menu is open.
#[derive(Clone, Copy, PartialEq)]
enum Menu {
    Time,
    Language,
}

// Three of them are the screen's own switches.
#[allow(clippy::struct_excessive_bools)]
pub struct View {
    host: Host,
    fields: Fields,
    /// None: not answered yet. `Err`: the read failed.
    read: Option<Result<Read, ()>>,
    /// The choices not typed in a box.
    time_24h: bool,
    remind_day: bool,
    remind_hour: bool,
    guest_lang: Option<String>,
    menu: Option<Menu>,
    saving: bool,
    failed: Option<SharedString>,
}

impl Screen for View {
    fn new(host: Host, _: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut field = |label: &'static str, hint: &'static str, many: bool| {
            let field = cx.new(|cx| if many { TextInput::area(label, hint, cx) } else { TextInput::new(label, hint, cx) });
            // Save lights up as the person types.
            cx.observe(&field, |_, _, cx| cx.notify()).detach();
            field
        };
        let fields = Fields {
            name: field("Name", "Your name", false),
            handle: field("Link ends", "your-name", false),
            welcome: field("Welcome message", "Optional", true),
            email: field("Email", "you@example.com", false),
            timezone: field("Timezone", "Europe/London", false),
        };
        let mut view = Self {
            host,
            fields,
            read: None,
            time_24h: false,
            remind_day: false,
            remind_hour: false,
            guest_lang: None,
            menu: None,
            saving: false,
            failed: None,
        };
        view.load(cx);
        view
    }
}

impl View {
    fn load(&mut self, cx: &mut Context<Self>) {
        self.read = None;
        cx.notify();
        // A picture run draws a made-up person.
        #[cfg(feature = "pictures")]
        if crate::pictures::taking() {
            self.show(sample(), cx);
            return;
        }
        let Some(session) = self.host.session() else {
            self.read = Some(Err(()));
            return;
        };
        let work = cx.background_executor().spawn(async move { read(&session) });
        cx.spawn(async move |this, cx| {
            let got = work.await;
            this.update(cx, |this, cx| {
                if let Ok(got) = got {
                    this.show(got, cx);
                } else {
                    this.read = Some(Err(()));
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn show(&mut self, got: Read, cx: &mut Context<Self>) {
        self.fill(&got.settings, cx);
        self.read = Some(Ok(got));
        cx.notify();
    }

    fn fill(&mut self, s: &Settings, cx: &mut Context<Self>) {
        let f = &self.fields;
        for (field, text) in [(&f.name, &s.name), (&f.handle, &s.handle), (&f.welcome, &s.welcome), (&f.email, &s.email), (&f.timezone, &s.timezone)] {
            field.update(cx, |field, cx| field.set_text(text, cx));
        }
        (self.time_24h, self.remind_day, self.remind_hour, self.guest_lang) = (s.time_24h, s.remind_day, s.remind_hour, s.guest_lang.clone());
    }

    /// What the screen holds now.
    fn typed(&self, cx: &Context<Self>) -> Settings {
        let text = |field: &Entity<TextInput>| field.read(cx).text().trim().to_string();
        let f = &self.fields;
        Settings {
            name: text(&f.name),
            handle: text(&f.handle),
            welcome: text(&f.welcome),
            email: text(&f.email),
            timezone: text(&f.timezone),
            time_24h: self.time_24h,
            remind_day: self.remind_day,
            remind_hour: self.remind_hour,
            guest_lang: self.guest_lang.clone(),
        }
    }

    fn send(&mut self, cx: &mut Context<Self>) {
        let Some(Ok(got)) = &self.read else { return };
        let (before, after) = (got.settings.clone(), self.typed(cx));
        let Some(session) = self.host.session() else {
            self.failed = Some(AWAY.into());
            cx.notify();
            return;
        };
        (self.saving, self.failed) = (true, None);
        cx.notify();
        let work = cx.background_executor().spawn(async move {
            let done = save(&session, &before, &after);
            // No answer may still have saved: read again, so the next save compares with what's there.
            let now = matches!(done, Err(Fail::Away)).then(|| read(&session).ok()).flatten();
            (done, now)
        });
        cx.spawn(async move |this, cx| {
            let (done, now) = work.await;
            this.update(cx, |this, cx| {
                this.saving = false;
                match done {
                    Ok((saved, words)) => {
                        this.fill(&saved, cx);
                        if let Some(Ok(got)) = &mut this.read {
                            got.settings = saved;
                        }
                        this.host.say(words, cx);
                        this.host.changed();
                    }
                    Err(Fail::Said(words)) => this.failed = Some(words.into()),
                    // The window notices an ended session at its next look.
                    Err(Fail::SignedOut) => this.host.changed(),
                    Err(Fail::Away) => {
                        // What's typed stays in the boxes.
                        if let Some(now) = now {
                            this.read = Some(Ok(now));
                        }
                        this.failed = Some(AWAY.into());
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn form(&self, got: &Read, colours: Palette, cx: &mut Context<Self>) -> Stateful<Div> {
        let f = &self.fields;
        // The box draws its own border.
        let boxed = |field: &Entity<TextInput>| div().w(px(280.)).child(field.clone());
        let booking = card(
            colours,
            [
                line("Name", None, boxed(&f.name), colours),
                line("Link ends", Some(super::HANDLE_HINT), boxed(&f.handle), colours),
                line("Welcome message", None, boxed(&f.welcome), colours),
                line("Email", Some(super::EMAIL_HINT), boxed(&f.email), colours),
            ],
        );
        let booking = if got.languages.is_empty() {
            booking
        } else {
            let labels: Vec<SharedString> = [OWN_LANGUAGE.into()].into_iter().chain(got.languages.iter().map(|(_, name)| name.clone().into())).collect();
            let chosen = got.languages.iter().position(|(code, _)| Some(code) == self.guest_lang.as_ref()).map_or(0, |i| i + 1);
            let codes: Vec<String> = got.languages.iter().map(|(code, _)| code.clone()).collect();
            let pick = self.choose("language", "Emails and pages for guests", Menu::Language, &labels, chosen, colours, cx, move |this, i| {
                this.guest_lang = i.checked_sub(1).and_then(|i| codes.get(i).cloned());
            });
            booking.child(line("Guest language", None, pick, colours).border_t_1().border_color(rgb(colours.border)))
        };
        let labels: Vec<SharedString> = TIME_CHOICES.iter().map(|(label, _)| (*label).into()).collect();
        let chosen = TIME_CHOICES.iter().position(|(_, long)| *long == self.time_24h).unwrap_or(0);
        let format = self.choose("time-format", "Time format", Menu::Time, &labels, chosen, colours, cx, |this, i| {
            this.time_24h = TIME_CHOICES.get(i).is_some_and(|(_, long)| *long);
        });
        let time = card(colours, [line("Timezone", None, boxed(&f.timezone), colours), line("Time format", None, format, colours)]);
        let (day, hour) = (cx.entity(), cx.entity());
        let reminders = card(
            colours,
            [
                div().p(px(8.)).child(switch("remind-day", "Guests, a day before", self.remind_day, colours, move |on, _, cx| {
                    day.update(cx, |this, cx| {
                        this.remind_day = on;
                        cx.notify();
                    });
                })),
                div().p(px(8.)).child(switch("remind-hour", "Guests, an hour before", self.remind_hour, colours, move |on, _, cx| {
                    hour.update(cx, |this, cx| {
                        this.remind_hour = on;
                        cx.notify();
                    });
                })),
            ],
        );
        let changed = self.typed(cx) != got.settings;
        let go = if self.saving {
            disabled_button("save", "Saving", Kind::Primary, false, None, colours)
        } else if changed {
            button("save", "Save", Kind::Primary, false, None, colours, cx.listener(|this, _, _, cx| this.send(cx)))
        } else {
            disabled_button("save", "Save", Kind::Primary, false, None, colours)
        };
        let failed =
            self.failed.clone().map(|words| div().id("failed").role(Role::Alert).aria_label(words.clone()).text_color(rgb(colours.destructive)).child(words));
        div()
            .id("settings")
            .size_full()
            .overflow_y_scroll()
            .flex()
            .flex_col()
            .gap(px(8.))
            .pb(px(24.))
            .child(div().id("title").role(Role::Heading).aria_label("Settings").child(display("Settings", 28.)))
            .child(heading("Booking page"))
            .child(booking.flex_shrink_0())
            .child(heading("Time"))
            .child(time.flex_shrink_0())
            .child(heading("Reminders"))
            .child(reminders.flex_shrink_0())
            .child(div().text_size(px(12.)).text_color(rgb(colours.muted_foreground)).child(reminder_line(got.emails_on)))
            .children(failed)
            .child(div().flex().flex_shrink_0().pt(px(8.)).child(go))
    }

    /// A menu that knows it is the open one.
    #[allow(clippy::too_many_arguments)]
    fn choose(
        &self,
        id: &'static str,
        name: &'static str,
        menu: Menu,
        labels: &[SharedString],
        chosen: usize,
        colours: Palette,
        cx: &mut Context<Self>,
        set: impl Fn(&mut Self, usize) + 'static,
    ) -> Div {
        let (open, pick) = (cx.entity(), cx.entity());
        select(
            id,
            name,
            labels,
            chosen,
            self.menu == Some(menu),
            colours,
            move |yes, _, cx| {
                open.update(cx, |this, cx| {
                    this.menu = yes.then_some(menu);
                    cx.notify();
                });
            },
            move |i, _, cx| {
                pick.update(cx, |this, cx| {
                    set(this, i);
                    cx.notify();
                });
            },
        )
        .w(px(280.))
    }
}

const AWAY: &str = "Couldn't save. Check your connection and try again.";

fn heading(words: &'static str) -> Stateful<Div> {
    div().id(words).role(Role::Heading).aria_label(words).pt(px(12.)).font_weight(FontWeight::SEMIBOLD).child(words)
}

/// Rows in a box, a line between each.
fn card(colours: Palette, rows: impl IntoIterator<Item = Div>) -> Div {
    let rows = rows.into_iter().enumerate().map(move |(i, row)| row.when(i > 0, |row| row.border_t_1().border_color(rgb(colours.border))));
    div().flex().flex_col().px(px(8.)).max_w(px(560.)).rounded(px(8.)).border_1().border_color(rgb(colours.border)).bg(rgb(colours.card)).children(rows)
}

fn line(label: &'static str, hint: Option<&'static str>, control: impl IntoElement, colours: Palette) -> Div {
    let words = div()
        .flex()
        .flex_col()
        .flex_1()
        .min_w(px(0.))
        .child(label)
        .children(hint.map(|hint| div().text_size(px(11.)).text_color(rgb(colours.muted_foreground)).child(hint)));
    div().flex().items_center().justify_between().gap(px(12.)).p(px(8.)).child(words).child(control)
}

impl Render for View {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = theme::palette(window);
        match &self.read {
            None => div().size_full().p(px(24.)).text_color(rgb(colours.muted_foreground)).child("Loading your settings").into_any_element(),
            Some(Err(())) => {
                let again = button("again", "Try again", Kind::Outline, false, None, colours, cx.listener(|this, _, _, cx| this.load(cx)));
                notice(WARNING, "Can't load your settings", "Check your connection and try again.", Some(again), colours).into_any_element()
            }
            Some(Ok(got)) => {
                let got = got.clone();
                self.form(&got, colours, cx).into_any_element()
            }
        }
    }
}

#[cfg(feature = "pictures")]
fn sample() -> Read {
    Read {
        settings: Settings {
            name: "Sam Host".into(),
            email: "sam@example.com".into(),
            handle: "sam".into(),
            welcome: String::new(),
            timezone: "Asia/Kolkata".into(),
            time_24h: true,
            remind_day: true,
            remind_hour: true,
            guest_lang: None,
        },
        emails_on: true,
        languages: vec![("de".into(), "Deutsch".into()), ("es".into(), "Español".into())],
    }
}

// Built with the pictures' test support, as `ui/select.rs`'s test is.
#[cfg(all(test, feature = "pictures"))]
mod tests {
    use gpui::{Modifiers, TestAppContext, WeakEntity};
    use std::sync::Arc;

    use super::*;

    #[gpui::test]
    fn a_change_is_seen_and_a_switch_put_back_is_no_change(cx: &mut TestAppContext) {
        let host = Host {
            folder: std::env::temp_dir().join("calvio-no-server"),
            shown: Arc::default(),
            ask: std::sync::mpsc::channel().0,
            shell: WeakEntity::new_invalid(),
        };
        let (view, cx) = cx.add_window_view(|window, cx| View::new(host, window, cx));
        view.update(cx, |view, cx| view.show(sample(), cx));
        cx.run_until_parked();
        let changed = |cx: &mut gpui::VisualTestContext| view.update(cx, |view, cx| view.typed(cx) != sample().settings);
        assert!(!changed(cx), "what was read is no change");
        view.update(cx, |view, cx| view.fields.name.update(cx, |field, cx| field.set_text("Sam H", cx)));
        assert!(changed(cx));
        view.update(cx, |view, cx| view.fields.name.update(cx, |field, cx| field.set_text("Sam Host ", cx)));
        assert!(!changed(cx), "a space at the end is no change");
        let at = cx.debug_bounds("time-format").expect("the menu").center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
        let at = cx.debug_bounds("time-format-0").expect("its first choice").center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
        view.update(cx, |view, cx| assert!(!view.typed(cx).time_24h && view.menu.is_none()));
        assert!(changed(cx));
    }
}
