import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, CalendarDays, ChartColumn, ChevronsUpDown, ClipboardList, Clock, ExternalLink, House, Info, LogOut, RefreshCw, Settings, Users } from "lucide-react";
import { Button } from "@/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/ui/dropdown-menu";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton,
  SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from "@/ui/sidebar";
import { Toaster } from "@/ui/sonner";
import { act, config, inDesktop } from "./api";
import { LoadFailed } from "./ui/ErrorBoundary";
import { loadOwner, waitsForYou, type Profile } from "./format";
import { Skeleton } from "@/ui/skeleton";
import type { Calendars } from "./calendar/use-setup";
import { dueReminders, groupKey, keepSent, sentKey, type Upcoming } from "./ui/reminders";

// Each screen is its own file, fetched when first shown; the rest are fetched once the first is up, so switching stays instant.
const screens = {
  home: () => import("./bookings/Home").then((m) => ({ default: m.Home })),
  events: () => import("./events/EventTypes").then((m) => ({ default: m.EventTypes })),
  hours: () => import("./events/Availability").then((m) => ({ default: m.Availability })),
  bookings: () => import("./bookings/Bookings").then((m) => ({ default: m.Bookings })),
  forms: () => import("./forms/Forms").then((m) => ({ default: m.Forms })),
  insights: () => import("./bookings/Insights").then((m) => ({ default: m.Insights })),
  team: () => import("./teams/Teams").then((m) => ({ default: m.Teams })),
  settings: () => import("./account/Settings").then((m) => ({ default: m.Settings })),
  about: () => import("./account/About").then((m) => ({ default: m.About })),
};
const Home = lazy(screens.home), CopyPage = lazy(() => import("./bookings/Home").then((m) => ({ default: m.CopyPage })));
const EventTypes = lazy(screens.events), Availability = lazy(screens.hours), Bookings = lazy(screens.bookings), SettingsSection = lazy(screens.settings);
const About = lazy(screens.about), Forms = lazy(screens.forms), Insights = lazy(screens.insights), Teams = lazy(screens.team);
const PlanNotices = lazy(() => import("./account/PlanCard").then((m) => ({ default: m.PlanNotices })));
const Welcome = lazy(() => import("./auth/Welcome").then((m) => ({ default: m.Welcome })));

// Same section names and hashes as before, so old links like /dashboard#bookings keep working.
const SECTIONS = [
  { id: "home", title: "Today", icon: House },
  { id: "bookings", title: "Bookings", icon: CalendarDays },
  { id: "events", title: "Event types", icon: Clock },
  { id: "hours", title: "Hours", icon: CalendarClock },
  { id: "settings", title: "Settings", icon: Settings },
  // Phones open these from the menu, as the tab bar holds the five above.
  { id: "forms", title: "Forms", icon: ClipboardList },
  { id: "team", title: "Team", icon: Users },
  { id: "insights", title: "Insights", icon: ChartColumn },
  // Opened from the account menu, so it stays out of the sidebar list.
  { id: "about", title: "About", icon: Info },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

const current = (): SectionId => (SECTIONS.find((s) => "#" + s.id === location.hash)?.id ?? "home");

export function Dashboard() {
  const [section, setSection] = useState<SectionId>(current);
  const [me, setMe] = useState<Profile | null>(null);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(0); // requests the owner hasn't answered
  const heading = useRef<HTMLHeadingElement>(null);

  const loadMe = () => { setFailed(false); loadOwner<Profile>(act).then(setMe, () => setFailed(true)); };
  useEffect(() => {
    // Move focus to the new section's heading so screen readers announce the change.
    const onHash = () => { setSection(current()); heading.current?.focus(); };
    addEventListener("hashchange", onHash);
    loadMe();
    act<Parameters<typeof waitsForYou>[0][]>("list_bookings").then((l) => setWaiting(l.filter(waitsForYou).length), () => {});
    const warm = setTimeout(() => Object.values(screens).forEach((load) => load().catch(() => {})), 1500);
    return () => { clearTimeout(warm); removeEventListener("hashchange", onHash); };
  }, []);

  useMeetingReminders(me);

  const title = SECTIONS.find((s) => s.id === section)!.title;
  useEffect(() => { document.title = `${title} · ${config.appName}`; }, [title]);

  if (me && (me.setup_step ?? 2) < 2) return <Suspense><Welcome me={me} onDone={(to) => { setMe({ ...me, setup_step: 2 }); location.hash = to; }} /></Suspense>;

  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader>
          <div className="flex items-center gap-2 px-2 py-1.5">
            <img src="/app/favicon.svg" alt="" className="size-7" />
            <span className="text-lg font-semibold tracking-tight">{config.appName}</span>
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup><SectionNav list={SECTIONS.slice(0, 5)} section={section} waiting={waiting} /></SidebarGroup>
          <SidebarGroup><SectionNav list={SECTIONS.slice(5, -1)} section={section} waiting={waiting} /></SidebarGroup>
        </SidebarContent>
        <SidebarFooter>{me && <OwnerMenu me={me} />}</SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0 bg-background pb-20 md:pb-0">
        <header className="relative mx-auto flex w-full max-w-7xl shrink-0 flex-wrap items-center gap-2 px-4 pt-4 md:px-12 md:pt-8">
          <SidebarTrigger className="md:absolute md:left-3" />
          <h1 ref={heading} tabIndex={-1} className={section === "home" ? "text-sm font-normal text-muted-foreground outline-none" : "font-serif text-3xl tracking-tight outline-none"}>{section === "home" && me ? new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: me.timezone || undefined }).format(new Date()) : title}</h1>
          <div className="ml-auto flex items-center gap-2">{me && <CalendarTrouble />}<UpdateReady />{me && section === "home" && <Suspense><CopyPage me={me} /></Suspense>}</div>
        </header>
        <div className="mx-auto w-full max-w-7xl flex-1 p-4 pt-6 md:px-12 md:pb-12">
          <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
            {failed && section !== "about" && <LoadFailed onRetry={loadMe} label="Try again" />}
            {!me && !failed && section !== "about" && <Skeleton className="h-96 rounded-xl" />}
            {me && (section === "home" || section === "bookings") && <PlanNotices key={section} today={section === "home"} timeZone={me.timezone || undefined} />}
            {me && section === "home" && <Home me={me} onWaiting={setWaiting} />}
            {me && section === "events" && <EventTypes me={me} />}
            {me && section === "hours" && <Availability me={me} />}
            {me && section === "bookings" && <Bookings me={me} onWaiting={setWaiting} />}
            {me && section === "forms" && <Forms me={me} />}
            {me && section === "team" && <Teams me={me} />}
            {me && section === "insights" && <Insights me={me} />}
            {me && section === "settings" && <SettingsSection me={me} onChange={setMe} />}
            {section === "about" && <About />}
          </Suspense>
        </div>
      </SidebarInset>
      <TabBar section={section} waiting={waiting} />
      <Toaster position="bottom-center" mobileOffset={{ bottom: 84 }} />
    </SidebarProvider>
  );
}

/** A calendar that stopped working lets guests book over other meetings, so every screen says so. */
function CalendarTrouble() {
  const [broken, setBroken] = useState(false);
  useEffect(() => { act<Calendars>("list_calendars").then(({ calendars }) => setBroken(calendars.some((c) => c.needs_reconnect)), () => {}); }, []);
  return broken && <Button asChild variant="outline"><a href="#hours">Reconnect your calendar</a></Button>;
}

/** Shows a reload button once the server has a newer dashboard than this page. Never reloads by itself, so nothing being edited is lost. */
function UpdateReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!config.build || ready) return;
    const check = () => fetch("/api/version", { cache: "no-store" }).then((r) => r.json()).then(({ build }) => {
      if (!build || build === config.build) return;
      setReady(true);
      toast("A new version is ready", { id: "update-ready", action: { label: "Reload", onClick: () => location.reload() } });
    }, () => {});
    // Once on open too, so a page restored from the cache or a sleeping laptop learns about a deploy right away.
    check();
    const every = setInterval(check, 5 * 60_000);
    addEventListener("focus", check);
    return () => { clearInterval(every); removeEventListener("focus", check); };
  }, [ready]);
  if (!ready) return null;
  return <Button size="sm" variant="outline" onClick={() => location.reload()}><RefreshCw />Update ready</Button>;
}

const SENT = "reminders-sent";
const readSent = () => { try { return new Set<string>(JSON.parse(localStorage.getItem(SENT) ?? "[]")); } catch { return new Set<string>(); } };

/** Notifies the owner before each confirmed meeting while the dashboard is open in a browser. The desktop app shows the next meeting in the menu bar instead. */
function useMeetingReminders(me: Profile | null) {
  const minutes = me?.notify_minutes ?? 0, hour12 = me?.time_format !== "24h", timeZone = me?.timezone || undefined;
  useEffect(() => {
    if (!minutes || inDesktop || typeof Notification === "undefined") return;
    const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12, timeZone });
    let list: Upcoming[] = [];
    const open = (id: unknown) => {
      const b = list.find((x) => x.id === id);
      window.focus();
      if (!b?.meet_url) location.hash = "bookings";
      else window.open(b.meet_url, "_blank", "noopener");
    };
    const check = () => {
      if (Notification.permission !== "granted") return;
      const sent = readSent();
      for (const [b, ...rest] of dueReminders(list, minutes, Date.now(), sent)) {
        [b, ...rest].forEach((x) => sent.add(sentKey(x)));
        sent.add(groupKey(b));
        const body = `With ${b.guest_name}${rest.length ? ` and ${rest.length} other${rest.length > 1 ? "s" : ""}` : ""} at ${time.format(b.start_utc)}`;
        try {
          const n = new Notification(b.event_title, { body, tag: sentKey(b) });
          n.onclick = () => open(b.id);
        } catch {
          // Chrome on Android and iOS home-screen apps only allow notifications from a service worker; show it in the page instead.
          toast(b.event_title, { description: body, duration: Infinity, action: { label: "Open", onClick: () => open(b.id) } });
        }
      }
      localStorage.setItem(SENT, JSON.stringify([...sent]));
    };
    const load = () => act<Upcoming[]>("list_bookings").then((l) => {
      list = l;
      localStorage.setItem(SENT, JSON.stringify(keepSent(list, readSent())));
      check();
    }, () => {});
    load();
    // The list refreshes every minute too, so a meeting booked just before it starts still gets its reminder.
    const ticks = [setInterval(check, 30_000), setInterval(load, 60_000)];
    return () => ticks.forEach(clearInterval);
  }, [minutes, hour12, timeZone]);
}

/** On a phone the main screens are one tap away. The sidebar sheet still holds the account menu.
 *  At large text sizes the labels stop growing where a fifth of the screen is full. */
function TabBar({ section, waiting }: { section: SectionId; waiting: number }) {
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
      {SECTIONS.slice(0, 5).map((s) => (
        <a key={s.id} href={"#" + s.id} aria-current={s.id === section ? "page" : undefined}
          className="grid min-h-16 content-center justify-items-center gap-1 text-[length:min(0.75rem,4vw)]/[calc(1/0.75)] text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-primary">
          <span className="relative"><s.icon className="size-5" />{s.id === "bookings" && waiting > 0 && <span className="absolute -top-0.5 -right-1.5 size-2.5 rounded-full bg-sun ring-2 ring-background" />}</span>
          {s.id === "events" ? "Events" : s.title}{s.id === "bookings" && waiting > 0 && <span className="sr-only">, {waiting} waiting</span>}
        </a>
      ))}
    </nav>
  );
}

function SectionNav({ list, section, waiting }: { list: readonly (typeof SECTIONS)[number][]; section: SectionId; waiting: number }) {
  // On a phone the sidebar is a sheet; close it so focus can move to the new section's heading.
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu className="gap-1">
      {list.map((s) => (
        <SidebarMenuItem key={s.id}>
          <SidebarMenuButton asChild isActive={s.id === section} className="h-9 gap-3 px-3 data-[active=true]:font-semibold">
            <a href={"#" + s.id} aria-current={s.id === section ? "page" : undefined} onClick={() => { setOpenMobile(false); }}><s.icon /><span>{s.title}</span>{s.id === "bookings" && waiting > 0 && <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-sm bg-sun px-1 text-xs font-semibold text-sun-foreground tabular-nums">{waiting}<span className="sr-only"> waiting</span></span>}</a>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

function OwnerMenu({ me }: { me: Profile }) {
  const initial = me.name.trim().charAt(0).toUpperCase() || "?";
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg">
              <Avatar className="size-8">
                {me.photo_url && <AvatarImage src={me.photo_url} alt="" />}
                <AvatarFallback className="bg-accent font-semibold text-accent-foreground">{initial}</AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{me.name}</span>
                <span className="truncate text-xs text-muted-foreground">/{me.handle}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-56">
            <DropdownMenuLabel className="font-normal text-muted-foreground">Signed in as {me.name}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href={"/" + me.handle} target="_blank" rel="noreferrer"><ExternalLink />Open your booking page</a>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href="#about"><Info />About {config.appName}</a>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => (document.getElementById("signout") as HTMLFormElement).requestSubmit()}>
              <LogOut />Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <form id="signout" method="post" action="/logout" hidden />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
