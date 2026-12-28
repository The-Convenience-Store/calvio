//! The Bookings screen. Money, search, the week and private notes
//! aren't on it.

use gpui::{
    AnyElement, ClickEvent, Context, Div, FocusHandle, FontWeight, IntoElement, Render, Role, SharedString, Stateful, Window, div, prelude::*, px, rgb,
};

use super::{Entry, Lists, Past, by_day, read};
use crate::{
    actions, dialogs,
    model::{self, Profile, Status},
    screen::{Dialog, Host, Screen},
    server::{Fail, Session},
    today::{Act, MARK, muted},
    ui::{
        badge::{Badge, badge},
        parts::{Kind, button, display, notice},
        radio::radio,
        row::{list, row},
        tabs::tabs,
        theme::{self, Palette},
    },
};

pub const BUILT: bool = true;

const TABS: [&str; 3] = ["Upcoming", "Past", "Cancelled"];

/// The cancel dialog: which booking, and whether the ones after it in its series go too.
struct Cancel {
    id: String,
    rest: bool,
}

pub struct View {
    host: Host,
    focus: FocusHandle,
    tab: usize,
    /// None: not answered yet. `Err`: the last read failed and there's nothing older to show.
    lists: Option<Result<Lists, ()>>,
    past: Past,
    past_asked: bool,
    past_failed: bool,
    /// A page is on its way.
    past_reading: bool,
    chosen: Option<String>,
    cancel: Option<Cancel>,
    /// The look at the server these lists were read after, so a change anywhere reads them again.
    seen: Option<i64>,
}

impl Screen for View {
    fn new(host: Host, _: &mut Window, cx: &mut Context<Self>) -> Self {
        // The window is told of each look at the server.
        if let Some(shell) = host.shell.upgrade() {
            cx.observe(&shell, |this, _, cx| this.refresh(cx)).detach();
        }
        let mut view = Self {
            seen: host.checked(),
            host,
            focus: cx.focus_handle(),
            tab: 0,
            lists: None,
            past: Past::default(),
            past_asked: false,
            past_failed: false,
            past_reading: false,
            chosen: None,
            cancel: None,
        };
        view.load(cx);
        view
    }

    fn dialog(&mut self, colours: Palette, cx: &mut Context<Self>) -> Option<Dialog> {
        let cancel = self.cancel.as_ref()?;
        let Some(Ok(lists)) = &self.lists else { return None };
        let me = self.host.me()?;
        // Gone if it was cancelled elsewhere while the dialog was open.
        let entry = lists.upcoming.iter().find(|e| e.booking.id == cancel.id)?;
        let after = lists.after_in_series(entry);
        let guest = &entry.booking.guest;
        let (line, go) = cancel_words(guest, cancel.rest, after, entry.booking.told(&me));
        let title: SharedString = format!("Cancel the booking with {guest}?").into();
        let entity = cx.entity();
        let which = (after > 0).then(|| {
            let after = if after == 1 { "one".to_string() } else { after.to_string() };
            let choices = ["Just this booking".into(), format!("This one and the {after} after it").into()];
            radio("which", "What to cancel", &choices, usize::from(cancel.rest), colours, move |i, _, cx| {
                entity.update(cx, |this, cx| {
                    if let Some(cancel) = &mut this.cancel {
                        cancel.rest = i == 1;
                        cx.notify();
                    }
                });
            })
        });
        let foot = div()
            .flex()
            .justify_end()
            .gap(px(8.))
            .child(button("keep", "Keep booking", Kind::Ghost, false, None, colours, cx.listener(|this, _, _, cx| this.dismiss(cx))))
            .child(button("cancel-go", go, Kind::Destructive, false, None, colours, cx.listener(|this, _, _, cx| this.send_cancel(cx))));
        let panel = dialogs::frame(title.to_string(), line, colours).children(which).child(foot);
        Some(Dialog { title, focus: self.focus.clone(), body: dialogs::scrim(panel).size_full().into_any_element() })
    }

    fn dismiss(&mut self, cx: &mut Context<Self>) {
        if self.cancel.take().is_some() {
            cx.notify();
        }
    }
}

/// What the cancel dialog says, and its button.
fn cancel_words(guest: &str, rest: bool, after: usize, told: bool) -> (String, SharedString) {
    let many = rest && after > 0;
    let off = if many { "They come off both calendars" } else { "It comes off both calendars" };
    let line = if told { format!("{off}, and {guest} is told.") } else { format!("{off}. Emails are off, so let them know yourself.") };
    (line, if many { format!("Cancel {} bookings", after + 1).into() } else { "Cancel booking".into() })
}

impl View {
    /// Upcoming and cancelled, and the past again if it has been opened.
    fn load(&mut self, cx: &mut Context<Self>) {
        // A picture run draws the made-up day.
        #[cfg(feature = "pictures")]
        if crate::pictures::taking() {
            self.lists = Some(super::lists(&crate::today::sample_reply()).map_err(|_| ()));
            return;
        }
        let Some(session) = self.host.session() else {
            self.lists.get_or_insert(Err(()));
            return;
        };
        let past = self.past_asked;
        let work = cx.background_executor().spawn(async move {
            let older = past.then(|| {
                let mut page = Past::default();
                page.read_more(&session).map(|()| page)
            });
            (read(&session), older)
        });
        cx.spawn(async move |this, cx| {
            let (lists, older) = work.await;
            this.update(cx, |this, cx| {
                match lists {
                    Ok(lists) => this.lists = Some(Ok(lists)),
                    // What was read before stays.
                    Err(_) if matches!(this.lists, Some(Ok(_))) => {}
                    Err(_) => this.lists = Some(Err(())),
                }
                if let Some(Ok(page)) = older {
                    this.past = page;
                    this.past_failed = false;
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        let checked = self.host.checked();
        if checked != self.seen {
            self.seen = checked;
            self.load(cx);
        }
    }

    fn read_older(&mut self, cx: &mut Context<Self>) {
        // A second press would read the same page twice.
        if self.past_reading {
            return;
        }
        self.past_asked = true;
        let Some(session) = self.host.session() else {
            self.past_failed = true;
            return;
        };
        (self.past_reading, self.past_failed) = (true, false);
        // What's there stays on screen while the next page is read.
        let mut past = self.past.clone();
        let work = cx.background_executor().spawn(async move {
            let done = past.read_more(&session);
            (past, done)
        });
        cx.spawn(async move |this, cx| {
            let (past, done) = work.await;
            this.update(cx, |this, cx| {
                this.past = past;
                (this.past_reading, this.past_failed) = (false, done.is_err());
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Sends one change, says how it went and reads the lists again.
    fn send(&mut self, job: impl FnOnce(&Session) -> Result<String, Fail> + Send + 'static, cx: &mut Context<Self>) {
        let Some(session) = self.host.session() else {
            self.host.say(actions::NOT_READ, cx);
            return;
        };
        let work = cx.background_executor().spawn(async move { job(&session) });
        cx.spawn(async move |this, cx| {
            let done = work.await;
            this.update(cx, |this, cx| {
                match done {
                    Ok(words) => this.host.say(words, cx),
                    Err(fail) => this.host.say(actions::failed(&fail).to_string(), cx),
                }
                this.host.changed();
                this.load(cx);
            })
            .ok();
        })
        .detach();
    }

    fn send_cancel(&mut self, cx: &mut Context<Self>) {
        let Some(Cancel { id, rest }) = self.cancel.take() else { return };
        let Some(Ok(lists)) = &self.lists else { return };
        let series = lists
            .upcoming
            .iter()
            .find(|e| e.booking.id == id)
            .filter(|e| rest && lists.after_in_series(e) > 0)
            .and_then(|e| e.series.as_ref())
            .map(|s| s.0.clone());
        self.send(
            move |session| match series {
                Some(series) => actions::cancel_rest(session, &series, &id),
                None => actions::cancel(session, &id),
            },
            cx,
        );
        cx.notify();
    }

    fn choose_tab(&mut self, tab: usize, cx: &mut Context<Self>) {
        self.tab = tab;
        if tab == 1 && !self.past_asked {
            self.read_older(cx);
        }
        cx.notify();
    }

    fn upcoming(&self, lists: &Lists, me: &Profile, colours: Palette, cx: &mut Context<Self>) -> AnyElement {
        if lists.upcoming.is_empty() {
            return empty("No upcoming bookings", "Share an event type link and new bookings show up here.", colours);
        }
        // The one picked, or the first, which is also where a cancelled one leaves you.
        let chosen = self.chosen.as_ref().and_then(|id| lists.upcoming.iter().find(|e| &e.booking.id == id)).unwrap_or(&lists.upcoming[0]);
        let today = model::day(crate::shell::now(), me);
        let mut days = div().w(px(280.)).flex_shrink_0().flex().flex_col().gap(px(6.));
        for (n, (heading, entries)) in by_day(&lists.upcoming, me).into_iter().enumerate() {
            let heading: SharedString = if heading == today { "Today".into() } else { heading.into() };
            let rows = entries.into_iter().map(|e| {
                let line = format!("{}, {}", model::time(e.booking.start, me), e.booking.title);
                let waiting = e.booking.status == Status::Pending;
                let said = format!("{}, {heading}, {line}{}", e.booking.guest, if waiting { ", waiting" } else { "" });
                let id = e.booking.id.clone();
                let choose = cx.listener(move |this, _: &ClickEvent, _, cx| {
                    this.chosen = Some(id.clone());
                    cx.notify();
                });
                let key = SharedString::from(format!("booking-{}", e.booking.id));
                row(key, e.booking.guest.clone(), line, said, e.booking.id == chosen.booking.id, colours, choose)
                    .when(waiting, |this| this.child(badge("Waiting", Badge::Dashed, colours)))
            });
            days = days.child(muted(heading.clone(), 12., colours)).child(list(("day", n), colours).aria_label(heading.clone()).children(rows));
        }
        div().flex().items_start().gap(px(24.)).child(days).child(self.detail(chosen, me, &today, colours, cx)).into_any_element()
    }

    fn detail(&self, e: &Entry, me: &Profile, today: &str, colours: Palette, cx: &mut Context<Self>) -> Stateful<Div> {
        let b = &e.booking;
        let day = model::day(b.start, me);
        let day = if day == today { "Today".to_string() } else { day };
        let when = format!("{day}, {} to {}", model::time(b.start, me), model::time(b.end, me));
        let answers = e
            .answers
            .iter()
            .map(|(question, answer)| div().flex().flex_col().child(muted(question.clone().into(), 12., colours)).child(div().child(answer.clone())));
        let facts = [
            e.hosted_by.clone(),
            e.form.clone().map(|form| format!("Came from your form: {form}")),
            e.email_note.map(Into::into),
            e.text_note.map(Into::into),
            b.untold.then(|| format!("{} may not know when you’re meeting. Check their address for a typo, or reach them another way.", b.guest)),
            e.release_at.map(|at| format!("Will be cancelled on {} at {} unless they confirm.", model::day(at, me), model::time(at, me))),
            (e.attendance == Some(false)).then(|| "Hasn’t said they’re coming.".into()),
        ];
        let id = SharedString::from(b.id.clone());
        let act = |what: Act| {
            let host = self.host.clone();
            move |_: &ClickEvent, window: &mut Window, cx: &mut gpui::App| host.act(what.clone(), window, cx)
        };
        let mut buttons = div().flex().flex_wrap().gap(px(8.)).mt(px(8.));
        if let Some(url) = e.join() {
            buttons = buttons.child(button("join", "Join meeting", Kind::Primary, false, None, colours, act(Act::Join(url.to_string().into()))));
        }
        // Someone else on the team answers for theirs.
        if e.can_change && b.status == Status::Pending {
            buttons = buttons.child(button("approve", "Approve", Kind::Primary, false, None, colours, act(Act::Approve(id.clone())))).child(button(
                "decline",
                "Decline",
                Kind::Outline,
                false,
                None,
                colours,
                act(Act::Decline(id)),
            ));
        } else if e.can_change {
            let guest = b.guest.clone();
            if b.mine && e.attendance == Some(false) {
                let (booking, guest) = (b.id.clone(), guest.clone());
                let coming = cx.listener(move |this, _: &ClickEvent, _, cx| {
                    let (booking, guest) = (booking.clone(), guest.clone());
                    this.send(move |s| actions::mark_coming(s, &booking, &guest), cx);
                });
                buttons = buttons.child(button("coming", "Mark as coming", Kind::Outline, false, None, colours, coming));
            }
            if b.mine && e.release_at.is_some() {
                let booking = b.id.clone();
                let keep = cx.listener(move |this, _: &ClickEvent, _, cx| {
                    let (booking, guest) = (booking.clone(), guest.clone());
                    this.send(move |s| actions::keep(s, &booking, &guest), cx);
                });
                buttons = buttons.child(button("keep-meeting", "Keep this meeting", Kind::Outline, false, None, colours, keep));
            }
            // A group's time can't be moved for one of its guests.
            if b.group.is_none() {
                buttons = buttons.child(button("move", "Move", Kind::Outline, false, None, colours, act(Act::Move(id))));
            }
            let booking = b.id.clone();
            let ask = cx.listener(move |this, _: &ClickEvent, window, cx| {
                this.cancel = Some(Cancel { id: booking.clone(), rest: false });
                window.focus(&this.focus, cx);
                cx.notify();
            });
            buttons = buttons.child(button("cancel", "Cancel booking", Kind::Ghost, false, None, colours, ask).text_color(rgb(colours.destructive)));
        }
        card(colours)
            .id("detail")
            .role(Role::Group)
            .aria_label(format!("{}, {when}", b.guest))
            .flex_1()
            .min_w_0()
            .gap(px(8.))
            .p(px(20.))
            .child(div().text_size(px(18.)).font_weight(FontWeight::SEMIBOLD).child(b.guest.clone()))
            .children(e.email.clone().map(|email| muted(email.into(), 12., colours)))
            .child(div().mt(px(8.)).child(format!("{when}, {}", b.title)))
            .children(b.place.clone().map(|place| muted(place.into(), 12., colours)))
            .children(answers)
            .children(facts.into_iter().flatten().map(|fact| muted(fact.into(), 12., colours)))
            .child(buttons)
    }

    fn past(&self, me: &Profile, colours: Palette, cx: &mut Context<Self>) -> AnyElement {
        if self.past.list.is_empty() {
            return if self.past_failed {
                failed(cx.listener(|this, _, _, cx| this.read_older(cx)), colours)
            } else if self.past_reading {
                muted("Loading".into(), 12., colours).into_any_element()
            } else {
                empty("No past bookings", "Meetings show here once they’re over, newest first.", colours)
            };
        }
        let rows = self.past.list.iter().enumerate().map(|(i, e)| {
            let year = model::written(e.booking.start, me.zone, "%A %-d %B %Y");
            let line = [Some(format!("{year}, {}", model::time(e.booking.start, me))), e.email.clone()];
            settled(i, e, &line.into_iter().flatten().collect::<Vec<_>>().join(". "), colours)
                .when(e.no_show, |this| this.child(div().flex().child(badge("No-show", Badge::Dashed, colours))))
        });
        let older = self.past.more.then(|| {
            div().flex().justify_center().child(button(
                "older",
                "Show older",
                Kind::Outline,
                false,
                None,
                colours,
                cx.listener(|this, _, _, cx| this.read_older(cx)),
            ))
        });
        div().flex().flex_col().gap(px(12.)).child(card(colours).children(rows)).children(older).into_any_element()
    }
}

fn cancelled(lists: &Lists, me: &Profile, colours: Palette) -> AnyElement {
    if lists.cancelled.is_empty() {
        return empty("Nothing cancelled", "Upcoming bookings that you or a guest cancel show here.", colours);
    }
    let rows = lists.cancelled.iter().enumerate().map(|(i, e)| {
        let when = format!("{}, {}", model::day(e.booking.start, me), model::time(e.booking.start, me));
        let line = e.ended.as_ref().map_or_else(|| when.clone(), |ended| format!("{when}. {ended}"));
        settled(i, e, &line, colours).children(e.reason.clone().map(|reason| div().mt(px(4.)).text_size(px(13.)).child(reason)))
    });
    card(colours).children(rows).into_any_element()
}

/// A booking that's over or off, as a row of its card.
fn settled(i: usize, e: &Entry, line: &str, colours: Palette) -> Div {
    let title = format!("{} with {}", e.booking.title, e.booking.guest);
    div()
        .flex()
        .flex_col()
        .px(px(16.))
        .py(px(10.))
        .when(i > 0, |this| this.border_t_1().border_color(rgb(colours.border)))
        .child(div().child(title))
        .child(muted(line.to_string().into(), 12., colours))
}

fn card(colours: Palette) -> Div {
    div().flex().flex_col().rounded(px(10.)).border_1().border_color(rgb(colours.border)).bg(rgb(colours.card))
}

fn empty(head: &'static str, line: &'static str, colours: Palette) -> AnyElement {
    notice(MARK, head, line, None, colours).h(px(360.)).into_any_element()
}

fn failed(again: impl Fn(&ClickEvent, &mut Window, &mut gpui::App) + 'static, colours: Palette) -> AnyElement {
    let again = button("again", "Try again", Kind::Primary, true, None, colours, again);
    notice(MARK, "We can’t reach Calvio", "Your guests can still book you.", Some(again), colours).h(px(360.)).into_any_element()
}

impl Render for View {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = theme::palette(window);
        let entity = cx.entity();
        let names: Vec<SharedString> = TABS.iter().map(|&tab| tab.into()).collect();
        let body = match (&self.lists, self.host.me()) {
            (Some(Err(())), _) => failed(
                cx.listener(|this, _, _, cx| {
                    this.lists = None;
                    this.load(cx);
                    cx.notify();
                }),
                colours,
            ),
            (Some(Ok(lists)), Some(me)) => match self.tab {
                0 => self.upcoming(lists, &me, colours, cx),
                1 => self.past(&me, colours, cx),
                _ => cancelled(lists, &me, colours),
            },
            _ => muted("Loading".into(), 12., colours).into_any_element(),
        };
        div()
            .flex()
            .flex_col()
            .gap(px(16.))
            .child(div().id("title").role(Role::Heading).aria_label("Bookings").child(display("Bookings", 28.)))
            .child(tabs("bookings-tabs", "Which bookings", &names, self.tab, colours, move |i, _, cx| {
                entity.update(cx, |this, cx| this.choose_tab(i, cx));
            }))
            .child(body)
    }
}

#[cfg(test)]
mod tests {
    use super::cancel_words;

    #[test]
    fn cancelling_says_how_many_go_and_who_hears() {
        let (line, go) = cancel_words("Robin Guest", true, 2, true);
        assert_eq!((line.as_str(), go.as_ref()), ("They come off both calendars, and Robin Guest is told.", "Cancel 3 bookings"));
        // Only this one, though others follow, and no email to tell them.
        let (line, go) = cancel_words("Robin Guest", false, 2, false);
        assert_eq!((line.as_str(), go.as_ref()), ("It comes off both calendars. Emails are off, so let them know yourself.", "Cancel booking"));
    }
}
