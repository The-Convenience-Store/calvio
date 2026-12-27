import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, MoreHorizontal, Plus, UserPlus } from "lucide-react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/ui/dropdown-menu";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Skeleton } from "@/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/ui/alert-dialog";
import { act } from "../api";
import { LoadFailed } from "../ui/ErrorBoundary";
import type { Profile } from "../format";
import { EmptyState } from "../ui/HeroArt";
import { copy } from "../ui/copy";
import { TeamActivity } from "./TeamActivity";
import { TeamReport } from "./TeamReport";
import { TeamRules, type Rules } from "./TeamRules";

const ROLES = { admin: "Admin", member: "Member", read_only: "View only" };
type Role = keyof typeof ROLES;
type Member = { id: string; name: string; email: string; role: Role; owner: boolean; you: boolean; suspended?: true };
type Team = { id: string; name: string; role: Role; /** This person is suspended here. */ suspended?: true; /** Left out for someone suspended. */ rules?: Rules; /** Where the hosted app's seats are bought. Null on a self-hosted server. */ team_page: string | null; members: Member[]; invites: { id: string; email: string | null; role: Role; expires_at: string }[] };
type Ask = { title: string; text: string; keep: string; yes: string; done: string; tool: string; args: Record<string, unknown> };

/** The people the owner works with, and the invites that bring them in. */
export function Teams({ me }: { me: Profile }) {
  const [list, setList] = useState<Team[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [naming, setNaming] = useState<Team | "new" | null>(null);
  const [inviting, setInviting] = useState<Team | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [viewing, setViewing] = useState<{ team: Team; what: "activity" | "report" } | null>(null);
  const [ruling, setRuling] = useState<Team | null>(null);
  const load = () => { setFailed(false); return act<Team[]>("list_teams").then(setList, (e) => { setFailed(true); toast.error(e.message); }); };
  useEffect(() => { load(); }, []);

  const run = async (tool: string, args: Record<string, unknown>, done: string) => {
    try { await act(tool, args); toast.success(done); } catch (e: any) { toast.error(e.message); }
    load();
  };
  if (!list) return failed ? <LoadFailed onRetry={load} label="Try again" /> : <Skeleton className="h-96 rounded-xl" />;
  const back = () => setViewing(null);
  if (viewing) return viewing.what === "report" ? <TeamReport team={viewing.team} onBack={back} /> : <TeamActivity team={viewing.team} me={me} onBack={back} />;
  return (
    <div className="grid gap-12">
      {list.length ? list.map((t) => (
        <TeamList key={t.id} team={t} run={run} onAsk={setAsk} onRename={() => setNaming(t)} onInvite={() => setInviting(t)} onView={(what) => setViewing({ team: t, what })} onRules={() => setRuling(t)} />
      )) : (
        <EmptyState title="Work as a team" text="Bring in the people you work with. Everyone keeps their own hours, calendar and bookings.">
          <Button onClick={() => setNaming("new")}><Plus />New team</Button>
        </EmptyState>
      )}
      {!!list.length && <Button variant="ghost" className="-ml-3 justify-self-start text-muted-foreground" onClick={() => setNaming("new")}><Plus />New team</Button>}

      <Dialog open={naming !== null} onOpenChange={(o) => !o && setNaming(null)}>
        <DialogContent>{naming && <NameForm team={naming === "new" ? null : naming} onDone={() => { setNaming(null); load(); }} />}</DialogContent>
      </Dialog>
      <Dialog open={ruling !== null} onOpenChange={(o) => !o && setRuling(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">{ruling?.rules && <TeamRules team={{ ...ruling, rules: ruling.rules }} onSaved={load} onDone={() => setRuling(null)} />}</DialogContent>
      </Dialog>
      <Dialog open={inviting !== null} onOpenChange={(o) => !o && setInviting(null)}>
        <DialogContent>{inviting && <InviteForm team={inviting} emails={me.emails === "on"} onMade={load} onDone={() => setInviting(null)} />}</DialogContent>
      </Dialog>
      <AlertDialog open={ask !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
            <AlertDialogDescription>{ask?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ask?.keep}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => ask && run(ask.tool, ask.args, ask.done)}>{ask?.yes}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TeamList({ team: t, run, onAsk, onRename, onInvite, onView, onRules }: { team: Team; run: (tool: string, args: Record<string, unknown>, done: string) => void; onAsk: (a: Ask) => void; onRename: () => void; onInvite: () => void; onView: (what: "activity" | "report") => void; onRules: () => void }) {
  const admin = t.role === "admin" && !t.suspended, owner = t.members.some((m) => m.you && m.owner);
  const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
  const leave = (m: Member): Ask => ({ title: `Leave ${t.name}?`, text: "Your event types and bookings stay yours. You need a new invite to come back.", keep: "Stay", yes: "Leave team", done: "You left the team", tool: "remove_member", args: { team_id: t.id, member_id: m.id } });
  const remove = (m: Member): Ask => ({ title: `Remove ${m.name}?`, text: "They leave the team right away. Their account, event types and bookings stay theirs.", keep: "Keep them", yes: "Remove", done: `${m.name} was removed`, tool: "remove_member", args: { team_id: t.id, member_id: m.id } });
  const suspend = (m: Member): Ask => ({ title: `Suspend ${m.name}?`, text: "They stop hosting for the team, and the event types it gave them stop taking bookings. Bookings they have stay, and so does everything of their own. You can bring them back any time.", keep: "Not now", yes: "Suspend", done: `${m.name} is suspended`, tool: "suspend_member", args: { team_id: t.id, member_id: m.id } });
  /** Only the owner changes another admin. */
  const mayChange = (m: Member) => admin && !m.owner && (owner || m.role !== "admin" || m.you);
  return (
    <section aria-labelledby={t.id} className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="grid min-w-0 gap-1">
          <h2 id={t.id} className="text-xl font-semibold wrap-anywhere">{t.name}</h2>
          <p className="text-muted-foreground">{t.suspended ? "You're suspended from this team. Your own page and bookings aren't affected, and an admin can bring you back." : t.members.length === 1 ? "Just you so far" : `${t.members.length} people`}</p>
          {!!t.rules?.keep_days && <p className="text-sm text-muted-foreground">Guest details from team bookings are deleted {t.rules.keep_days} days after the meeting.</p>}
        </div>
        {admin && (
          <div className="flex items-center gap-1">
            <Button onClick={onInvite}><UserPlus />Invite</Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={"More for " + t.name}><MoreHorizontal /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onView("report")}>Bookings report</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onView("activity")}>Activity</DropdownMenuItem>
                  <DropdownMenuItem onSelect={onRules}>Rules</DropdownMenuItem>
                  {t.team_page ? <DropdownMenuItem asChild><a href={t.team_page} target="_blank" rel="noreferrer">Seats and billing</a></DropdownMenuItem> : <DropdownMenuItem onSelect={onRename}>Rename</DropdownMenuItem>}
                  {!t.team_page && owner && <><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => onAsk({ title: `Delete ${t.name}?`, text: "The team goes for good, and its shared booking links stop working. Everyone in it keeps their own account, event types and bookings.", keep: "Keep it", yes: "Delete team", done: "Team deleted", tool: "delete_team", args: { team_id: t.id } })}>Delete team</DropdownMenuItem></>}
                </DropdownMenuContent>
              </DropdownMenu>
          </div>
        )}
      </div>
      <ul className="divide-y border-y">
        {t.members.map((m) => (
          <li key={m.id} className="flex min-h-18 flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-36">
              <p className="font-medium wrap-anywhere">{m.name}{m.you && <span className="font-normal text-muted-foreground"> (you)</span>}{m.suspended && <Badge variant="secondary" className="ml-2">Suspended</Badge>}</p>
              {m.email && m.email !== m.name && <p className="text-sm wrap-anywhere text-muted-foreground">{m.email}</p>}
            </div>
            {mayChange(m) ? (
              <Select value={m.role} onValueChange={(role) => run("set_member_role", { team_id: t.id, member_id: m.id, role }, "Role changed")}>
                <SelectTrigger className="w-32" aria-label={"Role of " + m.name}><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(ROLES).map(([k, n]) => <SelectItem key={k} value={k}>{n}</SelectItem>)}</SelectContent>
              </Select>
            ) : <span className="text-sm text-muted-foreground">{m.owner ? "Owner" : ROLES[m.role]}</span>}
            {!m.owner && (m.you ? <Button variant="ghost" size="sm" onClick={() => onAsk(leave(m))}>Leave</Button>
              : mayChange(m) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="ml-auto sm:ml-0" aria-label={"More for " + m.name}><MoreHorizontal /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {m.suspended ? <DropdownMenuItem onSelect={() => run("reactivate_member", { team_id: t.id, member_id: m.id }, `${m.name} is back`)}>Bring back</DropdownMenuItem>
                      : <DropdownMenuItem onSelect={() => onAsk(suspend(m))}>Suspend</DropdownMenuItem>}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => onAsk(remove(m))}>Remove</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}
          </li>
        ))}
        {t.invites.map((i) => (
          <li key={i.id} className="flex min-h-18 flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <p className="wrap-anywhere">{i.email ?? "Invite link"}</p>
              <p className="text-sm text-muted-foreground">Joins as {ROLES[i.role].toLowerCase()}. Works until {day.format(new Date(i.expires_at))}.</p>
            </div>
            <Badge variant="secondary">Invited</Badge>
            {admin && <Button variant="ghost" size="sm" onClick={() => run("revoke_invite", { team_id: t.id, id: i.id }, "Invite stopped")} aria-label={"Stop the invite for " + (i.email ?? "anyone with the link")}>Stop</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NameForm({ team, onDone }: { team: Team | null; onDone: () => void }) {
  const [name, setName] = useState(team?.name ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await act(team ? "rename_team" : "create_team", { name, ...(team ? { team_id: team.id } : {}) }); toast.success(team ? "Team renamed" : "Team made"); onDone(); } catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{team ? "Rename team" : "New team"}</DialogTitle>
        <DialogDescription>{team ? "Everyone in the team sees the new name." : "You own it, and can invite people next."}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="team-name">Name</Label>
        <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required aria-invalid={!!error} aria-describedby={error ? "team-error" : undefined} />
        {error && <p id="team-error" role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <DialogFooter><Button type="submit" disabled={busy}>{team ? "Save name" : "Make team"}</Button></DialogFooter>
    </form>
  );
}

function InviteForm({ team, emails, onMade, onDone }: { team: Team; emails: boolean; onMade: () => void; onDone: () => void }) {
  const hosted = team.team_page !== null, sends = hosted || emails;
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ url: string; emailed: boolean } | null>(null);
  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await act("invite_member", { team_id: team.id, role, ...(email.trim() ? { email: email.trim() } : {}) });
      onMade();
      if (r.url) setMade(r); else { toast.success("Invite sent to " + r.email); onDone(); }
    } catch (x: any) { setError(x.message); }
    setBusy(false);
  };
  if (made) return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{made.emailed ? "Invite sent" : "Your invite link is ready"}</DialogTitle>
        <DialogDescription>{made.emailed ? `We emailed it to ${email.trim()}. You can pass the link on yourself too.` : email.trim() && emails ? "The email didn't go out, so pass this link on yourself." : "Send it to the person you want in the team."} It works once, for 7 days, and won't be shown again.</DialogDescription>
      </DialogHeader>
      <Input readOnly value={made.url} aria-label="Invite link" onFocus={(e) => e.target.select()} />
      <DialogFooter><Button variant="outline" onClick={onDone}>Done</Button><Button onClick={() => copy(made.url, "Invite link copied")}><Copy />Copy invite link</Button></DialogFooter>
    </div>
  );
  return (
    <form onSubmit={invite} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Invite to {team.name}</DialogTitle>
        <DialogDescription>{hosted ? "We email them a link to join." : "You get a link that adds one person."}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="invite-email">Email{!hosted && <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
        <Input id="invite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required={hosted} autoComplete="off" aria-describedby="invite-help" />
        {!hosted && <p id="invite-help" className="text-sm text-muted-foreground">{sends ? "Add it and we send them the link too." : "This only reminds you who the link is for. This server doesn't send email."}</p>}
      </div>
      <div className="grid gap-2">
        <Label htmlFor="invite-role">Role</Label>
        <Select value={role} onValueChange={(r) => setRole(r as Role)}>
          <SelectTrigger id="invite-role" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(ROLES).map(([k, n]) => <SelectItem key={k} value={k}>{n}</SelectItem>)}</SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">{role === "admin" ? "Can invite and remove people, and change roles." : role === "member" ? "In the team, without managing who else is." : "Can look at the team and nothing more."}</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button type="submit" disabled={busy}>{hosted || (sends && email.trim()) ? "Send invite" : "Make invite link"}</Button></DialogFooter>
    </form>
  );
}
