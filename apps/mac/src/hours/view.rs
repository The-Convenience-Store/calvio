//! The Hours screen. Calendars aren't on it.

use chrono::NaiveDate;
use gpui::{
    AnyElement, AppContext, ClickEvent, Context, Div, Entity, FocusHandle, Focusable, FontWeight, IntoElement, Render, Role, SharedString, Window, div,
    prelude::*, px, rgb,
};

use super::{
    DAYS, Date, FIRST, NINE_TO_FIVE, ORDER, Outside, Range, Set, Week, add_set, added, line, long, outside_line, ranges, read_dates, read_sets, read_week,
    remove_date, remove_set, rename_set, save_date, save_week, typed_date, written,
};
use crate::{
    actions, dialogs, model,
    screen::{Dialog, Host, Screen},
    server::{Fail, Session},
    today::{MARK, muted},
    ui::{
        checkbox::checkbox,
        input::TextInput,
        parts::{Kind, PLUS, X, button, disabled_button, display, icon_button, notice},
        radio::radio,
        select::{menu, select},
        switch::switch,
        tabs::tabs,
        theme::{self, Palette},
    },
};

pub const BUILT: bool = true;

/// One range as typed: from and until.
type Fields = [Entity<TextInput>; 2];

struct Loaded {
    sets: Vec<Set>,
    /// What the server has, so Save only lights up when something changed.
    week: Week,
    dates: Vec<Date>,
}

/// What a press in a row of times changes: a day of the week, or None for the date in the dialog.
type Place = Option<usize>;

enum Open {
    /// A new set, or a new name for the one shown.
    Name { new: bool, name: Entity<TextInput> },
    /// `to` counts the other sets.
    Delete { to: usize, listed: bool },
    Date {
        /// A date already saved keeps its day.
        editing: Option<NaiveDate>,
        date: Entity<TextInput>,
        off: bool,
        times: Vec<Fields>,
        all: bool,
    },
}

pub struct View {
    host: Host,
    focus: FocusHandle,
    /// The set shown.
    set: String,
    /// None: not answered yet, or another set was just picked.
    loaded: Option<Result<Loaded, ()>>,
    zone: Entity<TextInput>,
    week: [Vec<Fields>; 7],
    open: Option<Open>,
    /// The "…" menu of the set shown.
    more: bool,
    /// The date last saved and how many bookings fall outside it.
    outside: Option<(NaiveDate, usize)>,
    saving: bool,
    seen: Option<i64>,
}

impl Screen for View {
    fn new(host: Host, _: &mut Window, cx: &mut Context<Self>) -> Self {
        if let Some(shell) = host.shell.upgrade() {
            cx.observe(&shell, |this, _, cx| this.refresh(cx)).detach();
        }
        let zone = field("Timezone", "Asia/Kolkata", "", cx);
        let mut view = Self {
            seen: host.checked(),
            host,
            focus: cx.focus_handle(),
            set: FIRST.into(),
            loaded: None,
            zone,
            week: Default::default(),
            open: None,
            more: false,
            outside: None,
            saving: false,
        };
        view.load(cx);
        view
    }

    fn dialog(&mut self, colours: Palette, cx: &mut Context<Self>) -> Option<Dialog> {
        let (title, panel) = match self.open.as_ref()? {
            Open::Name { new, name } => Self::name_dialog(*new, name.clone(), colours, cx),
            Open::Delete { to, listed } => self.delete_dialog(*to, *listed, colours, cx)?,
            Open::Date { editing, date, off, times, all } => self.date_dialog(*editing, date.clone(), *off, times, *all, colours, cx),
        };
        Some(Dialog { title, focus: self.focus.clone(), body: dialogs::scrim(panel).size_full().into_any_element() })
    }

    fn dismiss(&mut self, cx: &mut Context<Self>) {
        if self.open.take().is_some() {
            cx.notify();
        }
    }
}

fn field(label: &'static str, placeholder: &'static str, text: &str, cx: &mut Context<View>) -> Entity<TextInput> {
    let input = cx.new(|cx| {
        let mut input = TextInput::new(label, placeholder, cx);
        input.set_text(text, cx);
        input
    });
    // What's typed decides the errors and whether Save lights up.
    cx.observe(&input, |_, _, cx| cx.notify()).detach();
    input
}

fn fields(range: Range, hour12: bool, cx: &mut Context<View>) -> Fields {
    [field("From", "9:00", &written(range.start, hour12), cx), field("Until", "17:00", &written(range.end, hour12), cx)]
}

fn texts(rows: &[Fields], cx: &Context<View>) -> Vec<(String, String)> {
    rows.iter().map(|[from, to]| (from.read(cx).text().to_string(), to.read(cx).text().to_string())).collect()
}

impl View {
    fn hour12(&self) -> bool {
        self.host.me().is_some_and(|me| me.hour12)
    }

    fn load(&mut self, cx: &mut Context<Self>) {
        // A picture run draws a made-up week.
        #[cfg(feature = "pictures")]
        if crate::pictures::taking() {
            self.fill(sample(), cx);
            return;
        }
        let Some(session) = self.host.session() else {
            self.loaded.get_or_insert(Err(()));
            return;
        };
        let set = self.set.clone();
        let work = cx.background_executor().spawn(async move {
            let read = |set: &str| Ok::<_, Fail>(Loaded { sets: read_sets(&session)?, week: read_week(&session, set)?, dates: read_dates(&session, set)? });
            (read(&set), set)
        });
        cx.spawn(async move |this, cx| {
            let (read, set) = work.await;
            this.update(cx, |this, cx| {
                // Another set was picked meanwhile: these hours would be saved into it.
                if this.set != set {
                    return;
                }
                match read {
                    Ok(read) => this.fill(read, cx),
                    Err(_) if matches!(this.loaded, Some(Ok(_))) => {}
                    Err(_) => this.loaded = Some(Err(())),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// Takes what was read. Hours being edited stay as typed.
    fn fill(&mut self, mut read: Loaded, cx: &mut Context<Self>) {
        match &self.loaded {
            Some(Ok(before)) if self.changed(&before.week, cx) => read.week = before.week.clone(),
            _ => self.show_week(&read.week, cx),
        }
        self.loaded = Some(Ok(read));
    }

    fn show_week(&mut self, week: &Week, cx: &mut Context<Self>) {
        let hour12 = self.hour12();
        self.zone.update(cx, |zone, cx| zone.set_text(&week.zone, cx));
        for (day, rows) in week.days.iter().enumerate() {
            self.week[day] = rows.iter().map(|&range| fields(range, hour12, cx)).collect();
        }
    }

    /// The week as typed, and whether all of it can be saved.
    fn typed_week(&self, cx: &Context<Self>) -> (Week, bool) {
        let hour12 = self.hour12();
        let mut week = Week { zone: self.zone.read(cx).text().trim().to_string(), days: Default::default() };
        let mut fine = !week.zone.is_empty();
        for (day, rows) in self.week.iter().enumerate() {
            let (read, problems) = ranges(&texts(rows, cx), hour12);
            fine &= problems.iter().all(Option::is_none);
            week.days[day] = read;
        }
        (week, fine)
    }

    fn changed(&self, saved: &Week, cx: &Context<Self>) -> bool {
        let (week, fine) = self.typed_week(cx);
        !fine || week != *saved
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        let checked = self.host.checked();
        if checked != self.seen {
            self.seen = checked;
            self.load(cx);
        }
    }

    /// Sends one change, says how it went and reads everything again. A dialog stays open if it failed.
    fn send<T: Send + 'static>(
        &mut self,
        job: impl FnOnce(&Session) -> Result<T, Fail> + Send + 'static,
        done: impl FnOnce(&mut Self, T, &mut Context<Self>) -> String + 'static,
        cx: &mut Context<Self>,
    ) {
        // A second press would send it twice.
        if self.saving {
            return;
        }
        let Some(session) = self.host.session() else {
            self.host.say(actions::NOT_READ, cx);
            return;
        };
        self.saving = true;
        let work = cx.background_executor().spawn(async move { job(&session) });
        cx.spawn(async move |this, cx| {
            let result = work.await;
            this.update(cx, |this, cx| {
                this.saving = false;
                let words = match result {
                    Ok(value) => done(this, value, cx),
                    Err(fail) => actions::failed(&fail).to_string(),
                };
                this.host.say(words, cx);
                this.host.changed();
                this.load(cx);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        let (week, fine) = self.typed_week(cx);
        if !fine {
            return;
        }
        let set = self.set.clone();
        self.send(
            move |session| save_week(session, &set, &week).map(|words| (words, week)),
            |this, (words, week), _| {
                if let Some(Ok(loaded)) = &mut this.loaded {
                    loaded.week = week;
                }
                words
            },
            cx,
        );
    }

    /// Another set's hours replace what's on screen, so typed changes are asked about first.
    fn choose_set(&mut self, set: String, cx: &mut Context<Self>) {
        let Some(Ok(loaded)) = &self.loaded else { return };
        if set == self.set {
            return;
        }
        if self.changed(&loaded.week, cx) {
            self.host.say("Save your hours first", cx);
            return;
        }
        self.show_set(set, cx);
    }

    fn show_set(&mut self, set: String, cx: &mut Context<Self>) {
        self.set = set;
        (self.loaded, self.outside) = (None, None);
        self.load(cx);
        cx.notify();
    }

    fn open(&mut self, open: Open, window: &mut Window, cx: &mut Context<Self>) {
        match &open {
            Open::Name { name, .. } => window.focus(&name.focus_handle(cx), cx),
            Open::Date { editing: None, date, .. } => window.focus(&date.focus_handle(cx), cx),
            Open::Date { .. } | Open::Delete { .. } => window.focus(&self.focus, cx),
        }
        self.open = Some(open);
        cx.notify();
    }

    fn rows(&mut self, place: Place) -> Option<&mut Vec<Fields>> {
        match (place, &mut self.open) {
            (Some(day), _) => self.week.get_mut(day),
            (None, Some(Open::Date { times, .. })) => Some(times),
            _ => None,
        }
    }

    fn add_range(&mut self, place: Place, cx: &mut Context<Self>) {
        let hour12 = self.hour12();
        let Some(rows) = self.rows(place) else { return };
        let last = texts(rows, cx);
        let next = fields(added(&ranges(&last, hour12).0), hour12, cx);
        if let Some(rows) = self.rows(place) {
            rows.push(next);
        }
        cx.notify();
    }

    /// One row per range, each with why it can't be saved, then "Add hours".
    fn times(&self, place: Place, rows: &[Fields], colours: Palette, cx: &mut Context<Self>) -> Div {
        let name = place.map_or("Date", |day| DAYS[day]);
        let key = place.unwrap_or(7);
        let problems = ranges(&texts(rows, cx), self.hour12()).1;
        let lines = rows.iter().zip(problems).enumerate().map(|(i, ([from, to], problem))| {
            let remove = cx.listener(move |this, _: &ClickEvent, _, cx| {
                if let Some(rows) = this.rows(place).filter(|rows| i < rows.len()) {
                    rows.remove(i);
                    cx.notify();
                }
            });
            let remove = icon_button(("remove", key * 100 + i), format!("Remove these {name} hours"), X, colours, remove);
            div()
                .flex()
                .flex_col()
                .gap(px(4.))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(div().w(px(110.)).child(from.clone()))
                        .child(muted("to".into(), 12., colours))
                        .child(div().w(px(110.)).child(to.clone()))
                        .child(remove),
                )
                .children(problem.map(|words| div().text_size(px(12.)).text_color(rgb(colours.destructive)).child(words)))
        });
        let add = cx.listener(move |this, _: &ClickEvent, _, cx| this.add_range(place, cx));
        let add = button(("add", key), "Add hours", Kind::Ghost, false, Some(PLUS), colours, add).aria_label(format!("Add {name} hours"));
        // A ghost button's edge and padding hang left, so its plus starts where the fields do.
        div().flex().flex_col().gap(px(8.)).children(lines).child(div().flex().child(add.ml(px(-14.))))
    }

    fn sets_row(&self, loaded: &Loaded, colours: Palette, cx: &mut Context<Self>) -> Div {
        let names: Vec<SharedString> = loaded.sets.iter().map(|s| s.name.clone().into()).collect();
        let shown = loaded.sets.iter().position(|s| s.id == self.set).unwrap_or(0);
        let ids: Vec<String> = loaded.sets.iter().map(|s| s.id.clone()).collect();
        let entity = cx.entity();
        let pick = tabs("sets", "Which hours", &names, shown, colours, move |i, _, cx| {
            entity.update(cx, |this, cx| {
                if let Some(id) = ids.get(i) {
                    this.choose_set(id.clone(), cx);
                }
            });
        });
        let add = cx.listener(|this, _: &ClickEvent, window, cx| this.ask_name(true, window, cx));
        let (shown_menu, chosen) = (cx.entity(), cx.entity());
        // The first set can't be deleted.
        let mut actions: Vec<SharedString> = vec!["Rename".into()];
        if self.set != FIRST {
            actions.push("Delete".into());
        }
        let more = menu(
            "more",
            "Rename or delete these hours",
            &actions,
            Some(1),
            self.more,
            colours,
            move |open, _, cx| {
                shown_menu.update(cx, |this, cx| {
                    this.more = open;
                    cx.notify();
                });
            },
            move |i, window, cx| {
                chosen.update(cx, |this, cx| {
                    if i == 0 {
                        this.ask_name(false, window, cx);
                    } else {
                        this.open(Open::Delete { to: 0, listed: false }, window, cx);
                    }
                });
            },
        );
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(px(8.))
            .child(pick.flex_1())
            .child(button("add-set", "Add", Kind::Ghost, false, Some(PLUS), colours, add).aria_label("Add another set of hours"))
            .child(more)
    }

    fn ask_name(&mut self, new: bool, window: &mut Window, cx: &mut Context<Self>) {
        let now = match &self.loaded {
            Some(Ok(loaded)) if !new => loaded.sets.iter().find(|s| s.id == self.set).map(|s| s.name.clone()),
            // A copy starts from the hours on screen as saved.
            Some(Ok(loaded)) if self.changed(&loaded.week, cx) => {
                self.host.say("Save your hours first", cx);
                return;
            }
            _ => None,
        };
        let name = field("Name", "Evenings", &now.unwrap_or_default(), cx);
        self.open(Open::Name { new, name }, window, cx);
    }

    fn weekly(&self, loaded: &Loaded, colours: Palette, cx: &mut Context<Self>) -> Div {
        let used = loaded.sets.iter().find(|s| s.id == self.set).map(|s| &s.used_by);
        let line = match used {
            Some(titles) if loaded.sets.len() > 1 && !titles.is_empty() => format!("Used by {}.", titles.join(", ")),
            Some(_) if loaded.sets.len() > 1 => "No event type uses these yet.".into(),
            _ => "The hours you take meetings, each week.".into(),
        };
        let days = ORDER.iter().map(|&day| {
            let rows = &self.week[day];
            let entity = cx.entity();
            let toggle = switch(("day", day), DAYS[day], !rows.is_empty(), colours, move |on, _, cx| {
                entity.update(cx, |this, cx| {
                    let hour12 = this.hour12();
                    this.week[day] = if on { vec![fields(NINE_TO_FIVE, hour12, cx)] } else { Vec::new() };
                    cx.notify();
                });
            });
            let hours = if rows.is_empty() {
                // As tall as the switch beside it, so the words line up with the day.
                div().h(px(32.)).flex().items_center().child(muted("Unavailable".into(), 12., colours)).into_any_element()
            } else {
                self.times(Some(day), rows, colours, cx).into_any_element()
            };
            div()
                .flex()
                .items_start()
                .gap(px(24.))
                .py(px(10.))
                .border_t_1()
                .border_color(rgb(colours.border))
                .child(div().w(px(140.)).flex_shrink_0().child(toggle))
                .child(hours)
        });
        let days: Vec<_> = days.collect();
        let changed = self.changed(&loaded.week, cx);
        let ready = changed && !self.saving && self.typed_week(cx).1;
        let save = if ready {
            button("save", "Save hours", Kind::Primary, false, None, colours, cx.listener(|this, _, _, cx| this.save(cx)))
        } else {
            disabled_button("save", "Save hours", Kind::Primary, false, None, colours)
        };
        section("Weekly hours", line.into(), None, colours).children(days).child(
            div()
                .flex()
                .justify_end()
                .items_center()
                .gap(px(12.))
                .py(px(10.))
                .border_t_1()
                .border_color(rgb(colours.border))
                .when(!changed, |this| this.child(muted("Saved".into(), 12., colours)))
                .child(save),
        )
    }

    fn special(&self, loaded: &Loaded, colours: Palette, cx: &mut Context<Self>) -> Div {
        let hour12 = self.hour12();
        let many = loaded.sets.len() > 1;
        let add = cx.listener(|this, _: &ClickEvent, window, cx| {
            let date = field("Date", "29 January", "", cx);
            this.open(Open::Date { editing: None, date, off: true, times: Vec::new(), all: true }, window, cx);
        });
        let add = button("add-date", "Add a date", Kind::Outline, false, Some(PLUS), colours, add);
        let rows = loaded.dates.iter().enumerate().map(|(i, date)| {
            let day = date.date;
            let off = date.ranges.is_empty();
            let words = match (off, many) {
                (true, true) if date.in_all => "Day off in all your hours".to_string(),
                (true, true) if !date.open_in.is_empty() => format!("Day off here only. Guests can still book you in {}.", date.open_in.join(", ")),
                _ => line(date, hour12),
            };
            let remove = cx.listener(move |this, _: &ClickEvent, _, cx| {
                let set = this.set.clone();
                this.outside = None;
                this.send(move |s| remove_date(s, &set, day), |_, words, _| words, cx);
            });
            let spread = (many && off && !date.in_all && !date.open_in.is_empty()).then(|| {
                let spread = cx.listener(move |this, _: &ClickEvent, _, cx| this.send_date(day, Vec::new(), true, cx));
                button(("spread", i), "Add to all my hours", Kind::Outline, false, None, colours, spread)
            });
            let edit = cx.listener(move |this, _: &ClickEvent, window, cx| this.edit_date(day, window, cx));
            let edit = button(("edit-date", i), "Edit", Kind::Ghost, false, None, colours, edit).aria_label(format!("Edit {}", long(day)));
            div()
                .flex()
                .items_center()
                .gap(px(12.))
                .py(px(10.))
                .border_t_1()
                .border_color(rgb(colours.border))
                .child(div().flex_1().min_w_0().flex().flex_col().child(div().child(long(day))).child(muted(words.into(), 12., colours)))
                .children(spread)
                .child(edit)
                .child(icon_button(("remove-date", i), format!("Remove {}", long(day)), X, colours, remove))
        });
        let rows: Vec<_> = rows.collect();
        let none = rows.is_empty().then(|| muted("No dates set. Your weekly hours apply every day.".into(), 12., colours));
        let outside =
            self.outside.map(|(day, count)| div().p(px(12.)).rounded(px(8.)).border_1().border_color(rgb(colours.destructive)).child(outside_line(day, count)));
        section("Days off and special hours", "These replace your weekly hours on that day.".into(), Some(add.into_any_element()), colours)
            .children(outside)
            .children(rows)
            .children(none)
    }

    fn edit_date(&mut self, day: NaiveDate, window: &mut Window, cx: &mut Context<Self>) {
        let Some(Ok(loaded)) = &self.loaded else { return };
        let Some(saved) = loaded.dates.iter().find(|d| d.date == day).cloned() else { return };
        let hour12 = self.hour12();
        let times = saved.ranges.iter().map(|&range| fields(range, hour12, cx)).collect();
        let date = field("Date", "29 January", &day.format("%Y-%m-%d").to_string(), cx);
        self.open(Open::Date { editing: Some(day), date, off: saved.ranges.is_empty(), times, all: saved.in_all }, window, cx);
    }

    fn name_dialog(new: bool, name: Entity<TextInput>, colours: Palette, cx: &mut Context<Self>) -> (SharedString, Div) {
        let (title, line, go): (&str, &str, &str) = if new {
            ("Another set of hours", "It starts as a copy of your hours, days off too. Then you change what’s different.", "Add set")
        } else {
            ("Rename", "Only you see this name.", "Save name")
        };
        let send = cx.listener(move |this, _: &ClickEvent, _, cx| this.send_name(new, cx));
        let foot = foot("Cancel", button("go", go, Kind::Primary, false, None, colours, send), colours, cx);
        (title.into(), dialogs::frame(title.into(), line.into(), colours).child(label("Name")).child(name).child(foot))
    }

    fn send_name(&mut self, new: bool, cx: &mut Context<Self>) {
        let Some(Open::Name { name, .. }) = &self.open else { return };
        let name = name.read(cx).text().trim().to_string();
        if name.is_empty() {
            self.host.say("Give these hours a name", cx);
            return;
        }
        let set = self.set.clone();
        if new {
            self.send(
                move |s| add_set(s, &name, &set),
                |this, id, cx| {
                    this.open = None;
                    this.show_set(id, cx);
                    "Hours added".into()
                },
                cx,
            );
        } else {
            self.send(
                move |s| rename_set(s, &set, &name),
                |this, words, _| {
                    this.open = None;
                    words
                },
                cx,
            );
        }
    }

    fn delete_dialog(&self, to: usize, listed: bool, colours: Palette, cx: &mut Context<Self>) -> Option<(SharedString, Div)> {
        let Some(Ok(loaded)) = &self.loaded else { return None };
        let set = loaded.sets.iter().find(|s| s.id == self.set)?;
        let others: Vec<&Set> = loaded.sets.iter().filter(|s| s.id != self.set).collect();
        let used = !set.used_by.is_empty();
        let title = format!("Delete {}?", set.name);
        let line = match set.used_by.len() {
            0 => "Bookings you already have stay.".to_string(),
            n => format!("{} {} these hours. Bookings you already have stay.", and_list(&set.used_by), if n == 1 { "uses" } else { "use" }),
        };
        let moves = used.then(|| {
            let names: Vec<SharedString> = others.iter().map(|s| s.name.clone().into()).collect();
            let (open, choose) = (cx.entity(), cx.entity());
            let name = match set.used_by.as_slice() {
                [one] => format!("{one} moves to"),
                _ => "They move to".to_string(),
            };
            let pick = select(
                "move-to",
                name.clone(),
                &names,
                to,
                listed,
                colours,
                move |now, _, cx| {
                    open.update(cx, |this, cx| {
                        if let Some(Open::Delete { listed, .. }) = &mut this.open {
                            *listed = now;
                            cx.notify();
                        }
                    });
                },
                move |i, _, cx| {
                    choose.update(cx, |this, cx| {
                        if let Some(Open::Delete { to, .. }) = &mut this.open {
                            *to = i;
                            cx.notify();
                        }
                    });
                },
            );
            div().flex().flex_col().gap(px(4.)).child(label(name)).child(pick)
        });
        let send = cx.listener(|this, _: &ClickEvent, _, cx| this.send_delete(cx));
        let go = match set.used_by.len() {
            0 => "Delete",
            1 => "Move it and delete",
            _ => "Move them and delete",
        };
        let keep = format!("Keep {}", set.name);
        let foot = foot(keep, button("go", go, Kind::Destructive, false, None, colours, send), colours, cx);
        Some((title.clone().into(), dialogs::frame(title, line, colours).children(moves).child(foot)))
    }

    fn send_delete(&mut self, cx: &mut Context<Self>) {
        let Some(Open::Delete { to, .. }) = self.open else { return };
        let Some(Ok(loaded)) = &self.loaded else { return };
        let Some(set) = loaded.sets.iter().find(|s| s.id == self.set).cloned() else { return };
        let to = (!set.used_by.is_empty()).then(|| loaded.sets.iter().filter(|s| s.id != set.id).nth(to).map(|s| s.id.clone())).flatten();
        self.send(
            move |s| remove_set(s, &set, to.as_deref()),
            |this, words, cx| {
                this.open = None;
                this.show_set(FIRST.into(), cx);
                words
            },
            cx,
        );
    }

    #[allow(clippy::too_many_arguments)]
    #[allow(clippy::too_many_arguments)]
    fn date_dialog(
        &self,
        editing: Option<NaiveDate>,
        date: Entity<TextInput>,
        off: bool,
        times: &[Fields],
        all: bool,
        colours: Palette,
        cx: &mut Context<Self>,
    ) -> (SharedString, Div) {
        let entity = cx.entity();
        let choices = ["Day off".into(), "Different hours".into()];
        let kind = radio("kind", "What happens on this date", &choices, usize::from(!off), colours, move |i, _, cx| {
            entity.update(cx, |this, cx| {
                let hour12 = this.hour12();
                let first = (i == 1).then(|| fields(NINE_TO_FIVE, hour12, cx));
                if let Some(Open::Date { off, times, .. }) = &mut this.open {
                    *off = i == 0;
                    if times.is_empty() {
                        times.extend(first);
                    }
                    cx.notify();
                }
            });
        });
        let many = matches!(&self.loaded, Some(Ok(loaded)) if loaded.sets.len() > 1);
        let every = many.then(|| {
            let entity = cx.entity();
            checkbox("in-all", "In all my hours", all, colours, move |now, _, cx| {
                entity.update(cx, |this, cx| {
                    if let Some(Open::Date { all, .. }) = &mut this.open {
                        *all = now;
                        cx.notify();
                    }
                });
            })
        });
        let hours = (!off).then(|| self.times(None, times, colours, cx));
        let send = cx.listener(|this, _: &ClickEvent, _, cx| this.save_typed_date(cx));
        let foot = foot("Cancel", button("go", "Save date", Kind::Primary, false, None, colours, send), colours, cx);
        let (title, line) = match editing {
            Some(day) => (long(day), "Change what happens on this date."),
            None => ("Add a date".to_string(), "Pick a date, then set a day off or different hours."),
        };
        let panel = dialogs::frame(title.clone(), line.into(), colours)
            .when(editing.is_none(), |this| this.child(label("Date")).child(date))
            .child(kind)
            .children(hours)
            .children(every)
            .child(foot);
        (title.into(), panel)
    }

    fn save_typed_date(&mut self, cx: &mut Context<Self>) {
        let Some(Open::Date { editing, date, off, times, all }) = &self.open else { return };
        let Some(me) = self.host.me() else { return };
        let today = model::written(crate::shell::now(), me.zone, "%Y-%m-%d");
        let day = editing.or_else(|| today.parse().ok().and_then(|today| typed_date(date.read(cx).text(), today)));
        let (read, problems) = ranges(&texts(times, cx), me.hour12);
        let many = matches!(&self.loaded, Some(Ok(loaded)) if loaded.sets.len() > 1);
        let (off, all) = (*off, *all && many);
        let Some(day) = day else {
            self.host.say("Write a date to come, like 29 January", cx);
            return;
        };
        if !off && read.is_empty() {
            self.host.say("Add hours, or choose day off", cx);
        } else if off || problems.iter().all(Option::is_none) {
            self.send_date(day, if off { Vec::new() } else { read }, all, cx);
        }
    }

    fn send_date(&mut self, day: NaiveDate, ranges: Vec<Range>, all: bool, cx: &mut Context<Self>) {
        let set = self.set.clone();
        let date = Date { date: day, ranges, in_all: all, open_in: Vec::new() };
        self.send(
            move |s| save_date(s, &set, &date, all),
            move |this, (words, outside): (String, Vec<Outside>), _| {
                this.open = None;
                this.outside = (!outside.is_empty()).then_some((day, outside.len()));
                words
            },
            cx,
        );
    }
}

fn label(words: impl Into<SharedString>) -> Div {
    div().text_size(px(12.)).font_weight(FontWeight::MEDIUM).child(words.into())
}

fn foot(keep: impl Into<SharedString>, go: impl IntoElement, colours: Palette, cx: &mut Context<View>) -> Div {
    let keep = button("keep", keep, Kind::Ghost, false, None, colours, cx.listener(|this, _, _, cx| this.dismiss(cx)));
    div().flex().justify_end().gap(px(8.)).child(keep).child(go)
}

fn section(title: &'static str, line: SharedString, action: Option<AnyElement>, colours: Palette) -> Div {
    let words = div()
        .flex_1()
        .flex()
        .flex_col()
        .child(div().id(title).role(Role::Heading).aria_label(title).text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).child(title))
        .child(muted(line, 12., colours));
    div().flex().flex_col().child(div().flex().items_center().gap(px(12.)).pb(px(12.)).child(words).children(action))
}

impl Render for View {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = theme::palette(window);
        let body = match &self.loaded {
            Some(Err(())) => {
                let again = cx.listener(|this, _: &ClickEvent, _, cx| {
                    this.loaded = None;
                    this.load(cx);
                    cx.notify();
                });
                let again = button("again", "Try again", Kind::Primary, true, None, colours, again);
                notice(MARK, "We can’t reach Calvio", "Your guests can still book you.", Some(again), colours).h(px(360.)).into_any_element()
            }
            Some(Ok(loaded)) => {
                let one = loaded.sets.len() < 2;
                let tabs = (!one).then(|| self.sets_row(loaded, colours, cx));
                let another = one.then(|| {
                    let add = cx.listener(|this, _: &ClickEvent, window, cx| this.ask_name(true, window, cx));
                    div()
                        .flex()
                        .flex_col()
                        .child(div().flex().child(button("add-set", "Add another set of hours", Kind::Ghost, false, Some(PLUS), colours, add).ml(px(-14.))))
                        .child(muted("For meetings that need different times, such as evenings.".into(), 12., colours))
                });
                let weekly = self.weekly(loaded, colours, cx);
                let special = self.special(loaded, colours, cx);
                div()
                    .flex()
                    .flex_col()
                    .gap(px(24.))
                    .child(div().flex().flex_col().gap(px(4.)).child(label("Timezone")).child(div().w(px(220.)).child(self.zone.clone())))
                    .children(tabs)
                    .child(weekly)
                    .child(special)
                    .children(another)
                    .into_any_element()
            }
            None => muted("Loading".into(), 12., colours).into_any_element(),
        };
        div().flex().flex_col().gap(px(16.)).child(div().id("title").role(Role::Heading).aria_label("Hours").child(display("Hours", 28.))).child(body)
    }
}

/// The dialogs and the menu can't be pressed in a picture run, so they're opened from here.
#[cfg(feature = "pictures")]
impl View {
    pub fn show(&mut self, what: &str, window: &mut Window, cx: &mut Context<Self>) {
        match what {
            "menu" | "delete" | "rename" => {
                self.show_set("hrs_1".into(), cx);
                match what {
                    "menu" => self.more = true,
                    "rename" => self.ask_name(false, window, cx),
                    _ => self.open(Open::Delete { to: 0, listed: false }, window, cx),
                }
            }
            "add-set" => self.ask_name(true, window, cx),
            "add-date" => {
                let date = field("Date", "29 January", "5 February", cx);
                self.open(Open::Date { editing: None, date, off: true, times: Vec::new(), all: true }, window, cx);
            }
            "edit-date" => self.edit_date(NaiveDate::from_ymd_opt(2027, 1, 29).expect("a date"), window, cx),
            "one-set" => {
                if let Some(Ok(loaded)) = &mut self.loaded {
                    loaded.sets.truncate(1);
                }
            }
            _ => {}
        }
        cx.notify();
    }
}

/// Two sets and a short week, for the pictures.
#[cfg(feature = "pictures")]
fn sample() -> Loaded {
    let set = |id: &str, name: &str, used_by: &[&str]| Set { id: id.into(), name: name.into(), used_by: used_by.iter().map(|&t| t.into()).collect() };
    let mut days: [Vec<Range>; 7] = Default::default();
    for day in &mut days[1..5] {
        *day = vec![NINE_TO_FIVE];
    }
    days[5] = vec![Range { start: 540, end: 780 }];
    let date = |month, day, ranges, in_all, open_in: &[&str]| Date {
        date: NaiveDate::from_ymd_opt(2027, month, day).expect("a date"),
        ranges,
        in_all,
        open_in: open_in.iter().map(|&n| n.into()).collect(),
    };
    Loaded {
        sets: vec![set(FIRST, "Working hours", &["Design review", "Intro call"]), set("hrs_1", "Evenings", &["Dinner call"])],
        week: Week { zone: "Asia/Kolkata".into(), days },
        dates: vec![date(1, 25, Vec::new(), true, &[]), date(1, 29, Vec::new(), false, &["Evenings"])],
    }
}

/// "A", "A and B", "A, B and C".
fn and_list(titles: &[String]) -> String {
    match titles {
        [rest @ .., last] if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => titles.concat(),
    }
}
