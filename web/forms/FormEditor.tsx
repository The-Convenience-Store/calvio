import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/ui/sheet";
import { Textarea } from "@/ui/textarea";
import { OPS, type Action, type Condition, type Op, type Rule } from "../../server/events/routing";
import { act } from "../api";
import type { EventType, Profile, Question } from "../format";
import { Field, QuestionList, fromDraft, lines, newId, toDraft, type Draft } from "../events/Questions";

export type RoutingForm = { id: string; slug: string; title: string; url: string; active: boolean; fields: Question[]; rules: Rule[]; fallback: Action; created_at: number; deleted_event_types?: number; this_month: { responses: number; booked: number } };

type Step = { kind: Action["kind"]; event_type_id: string; url: string; pass_answers: boolean; text: string };
type Check = { key: string; field: string; op: Op; value: string; min: string; max: string };
type RuleDraft = { key: string; match: "all" | "any"; when: Check[]; then: Step };

const STEPS: Record<Action["kind"], string> = { event: "Book an event type", url: "Open a page", message: "See a message", disqualify: "Hear it's not a fit" };
const SAYS: Record<Op, string> = { is: "is", in: "is one of", contains: "contains", between: "is between", email_domain: "is at", free_email: "is a personal address" };
const toStep = (a?: Action): Step => ({ kind: "event", event_type_id: "", url: "", pass_answers: false, text: "", ...a });
const fromStep = (s: Step) => s.kind === "event" ? { kind: s.kind, event_type_id: s.event_type_id } : s.kind === "url" ? { kind: s.kind, url: s.url, pass_answers: s.pass_answers } : { kind: s.kind, text: s.text };
/** A choice is always picked from its list here, so "is" and "is one of" are the same thing. */
const opsFor = (k: Question["kind"]) => (k === "choice" ? (["in"] as Op[]) : OPS[k]);
const toCheck = (c: Condition, fields: Question[]): Check => {
  const choice = fields.find((f) => f.id === c.field)?.kind === "choice";
  return { key: newId(), field: c.field, op: choice ? "in" : c.op, value: "value" in c ? (Array.isArray(c.value) ? c.value.join("\n") : c.value) : "", min: "min" in c ? String(c.min ?? "") : "", max: "max" in c ? String(c.max ?? "") : "" };
};
const fromCheck = ({ field, op, value, min, max }: Check) => ({ field, op,
  ...(op === "in" ? { value: lines(value) } : op === "email_domain" ? { value: value.split(/[\s,]+/).filter(Boolean) } : op === "between" ? { min: min === "" ? null : Number(min), max: max === "" ? null : Number(max) } : op === "free_email" ? {} : { value }) });
const START: Draft[] = [{ id: "q_name", kind: "short", label: "Name" }, { id: "q_email", kind: "email", label: "Email" }].map((q) => toDraft({ ...q, required: true } as Question));
const slugOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export function FormEditor({ form, events, me, dirty, onCancel, onDone }: { form: RoutingForm | null; events: EventType[]; me: Profile; dirty: React.RefObject<boolean>; onCancel: () => void; onDone: () => void }) {
  const [title, setTitle] = useState(form?.title ?? "");
  const [slug, setSlug] = useState(form?.slug ?? "");
  const slugTouched = useRef(!!form);
  const [qs, setQs] = useState<Draft[]>(() => form?.fields.map(toDraft) ?? START);
  const [rules, setRules] = useState<RuleDraft[]>(() => (form?.rules ?? []).map((r) => ({ key: newId(), match: r.match, when: r.when.map((c) => toCheck(c, form!.fields)), then: toStep(r.then) })));
  const [last, setLast] = useState<Step>(() => toStep(form?.fallback ?? { kind: "message", text: "" }));
  const [saving, setSaving] = useState(false);
  const snapshot = JSON.stringify([title, slug, qs, rules, last]);
  const start = useRef(snapshot);
  dirty.current = snapshot !== start.current;

  const routing = () => ({ fields: qs.map(fromDraft), rules: rules.map((r) => ({ match: r.match, when: r.when.map(fromCheck), then: fromStep(r.then) })), fallback: fromStep(last) });
  const update = (i: number, patch: Partial<RuleDraft>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) => { const n = [...rules]; [n[i], n[i + d]] = [n[i + d], n[i]]; setRules(n); };
  const check = (q?: Draft): Check => ({ key: newId(), field: q?.id ?? "", op: q ? opsFor(q.kind)[0] : "is", value: "", min: "", max: "" });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await (form ? act("update_form", { id: form.id, title, slug, ...routing() }) : act("create_form", { title, slug, ...routing() }));
      toast.success(form ? "Changes saved" : "Form created");
      onDone();
    } catch (err: any) { toast.error(err.message); }
    setSaving(false);
  };

  return (
    <form onSubmit={save} className="flex h-full min-h-0 flex-col">
      <SheetHeader className="border-b p-6">
        <SheetTitle className="text-xl">{form ? "Edit " + form.title : "New form"}</SheetTitle>
        <SheetDescription>Ask a few questions, then send each visitor to the right place.</SheetDescription>
      </SheetHeader>
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-8 overflow-y-auto p-6">
        <div className="grid gap-6">
          <Field label="Title" id="form-title">
            <Input id="form-title" required maxLength={100} placeholder="Tell us about your project" value={title}
              onChange={(e) => { setTitle(e.target.value); if (!slugTouched.current) setSlug(slugOf(e.target.value)); }} />
          </Field>
          <Field label="Link" id="form-slug">
            <div className="flex rounded-md border shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring">
              <span className="flex max-w-[60%] items-center border-r bg-muted px-3 text-sm text-muted-foreground"><span className="truncate">{location.host}/{me.handle}/form/</span></span>
              <input id="form-slug" required pattern="[a-z0-9][a-z0-9\-]{0,40}" title="Lowercase letters, digits and dashes" value={slug}
                onChange={(e) => { slugTouched.current = true; setSlug(e.target.value); }} className="h-9 min-w-0 flex-1 bg-transparent px-3 text-sm outline-none" />
            </div>
          </Field>
        </div>

        <section aria-labelledby="form-questions" className="grid gap-3">
          <div>
            <h3 id="form-questions" className="font-semibold">Questions</h3>
            <p className="text-sm text-muted-foreground">When a visitor goes on to book, what they told you here is filled in for them.</p>
          </div>
          <QuestionList qs={qs} setQs={setQs} kinds={["short", "long", "phone", "choice", "email", "number"]} />
        </section>

        <section aria-labelledby="form-rules" className="grid gap-3">
          <div>
            <h3 id="form-rules" className="font-semibold">Rules</h3>
            <p className="text-sm text-muted-foreground">Checked from the top. The first one that fits decides where they go.</p>
          </div>
          <ol className="grid gap-3">
            {rules.map((r, i) => (
              <li key={r.key} className="grid gap-3 rounded-lg border bg-card p-3" aria-label={"Rule " + (i + 1)}>
                <div className="flex items-center gap-1">
                  <span className="mr-auto font-medium">Rule {i + 1}</span>
                  <Button type="button" variant="ghost" size="icon" aria-label={"Move rule " + (i + 1) + " up"} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={"Move rule " + (i + 1) + " down"} disabled={i === rules.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={"Remove rule " + (i + 1)} className="text-destructive hover:text-destructive" onClick={() => setRules(rules.filter((_, j) => j !== i))}><X /></Button>
                </div>
                {r.when.map((c, k) => (
                  <CheckRow key={c.key} c={c} qs={qs} word={k === 0 ? "If" : r.match === "all" ? "and" : "or"}
                    onChange={(patch) => update(i, { when: r.when.map((x, j) => (j === k ? { ...x, ...patch } : x)) })}
                    onRemove={r.when.length > 1 ? () => update(i, { when: r.when.filter((_, j) => j !== k) }) : undefined} />
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="ghost" size="sm" className="-ml-3 text-muted-foreground" disabled={r.when.length >= 10} onClick={() => update(i, { when: [...r.when, check(qs[0])] })}><Plus />Add a check</Button>
                  {r.when.length > 1 && (
                    <Select value={r.match} onValueChange={(m) => update(i, { match: m as "all" | "any" })}>
                      <SelectTrigger size="sm" className="ml-auto" aria-label={"How rule " + (i + 1) + " fits"}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="all">All must fit</SelectItem><SelectItem value="any">Any can fit</SelectItem></SelectContent>
                    </Select>
                  )}
                </div>
                <StepFields id={r.key} label="They" step={r.then} events={events} onChange={(then) => update(i, { then })} />
              </li>
            ))}
          </ol>
          <Button type="button" variant="outline" className="justify-self-start" disabled={rules.length >= 30 || !qs.length}
            onClick={() => setRules([...rules, { key: newId(), match: "all", when: [check(qs.find((q) => q.kind === "choice" || q.kind === "number") ?? qs[0])], then: toStep() }])}>
            <Plus />Add a rule
          </Button>
        </section>

        <section aria-labelledby="form-last" className="grid gap-3">
          <div>
            <h3 id="form-last" className="font-semibold">Everyone else</h3>
            <p className="text-sm text-muted-foreground">For visitors no rule fits, or whose event type isn't taking bookings.</p>
          </div>
          <StepFields id="last" label="They" step={last} events={events} onChange={setLast} />
        </section>

        <TryIt qs={qs} routing={routing} rules={rules.length} snapshot={snapshot} />
      </div>
      <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>{form ? "Save changes" : "Create form"}</Button>
      </SheetFooter>
    </form>
  );
}

function CheckRow({ c, qs, word, onChange, onRemove }: { c: Check; qs: Draft[]; word: string; onChange: (patch: Partial<Check>) => void; onRemove?: () => void }) {
  const q = qs.find((x) => x.id === c.field), ops = q ? opsFor(q.kind) : [];
  const about = q?.label || "this question", picked = lines(c.value);
  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex items-center gap-2">
        <span className="w-7 shrink-0 text-sm text-muted-foreground">{word}</span>
        <Select value={q ? c.field : ""} onValueChange={(id) => onChange({ field: id, op: opsFor(qs.find((x) => x.id === id)!.kind)[0], value: "", min: "", max: "" })}>
          <SelectTrigger className="min-w-0 flex-1 [&>span]:truncate" aria-label="Question to check"><SelectValue placeholder="Pick a question" /></SelectTrigger>
          <SelectContent>{qs.map((x) => <SelectItem key={x.id} value={x.id}>{x.label || "Untitled question"}</SelectItem>)}</SelectContent>
        </Select>
        {onRemove && <Button type="button" variant="ghost" size="icon" aria-label={"Remove the check on " + about} onClick={onRemove}><X /></Button>}
      </div>
      {q && (
        <div className="grid grid-cols-1 gap-2 pl-9">
          {ops.length > 1 && (
            <Select value={ops.includes(c.op) ? c.op : ""} onValueChange={(op) => onChange({ op: op as Op, value: "" })}>
              <SelectTrigger className="w-full" aria-label={"How to check " + about}><SelectValue placeholder="Pick how to check it" /></SelectTrigger>
              <SelectContent>{ops.map((o) => <SelectItem key={o} value={o}>{SAYS[o]}</SelectItem>)}</SelectContent>
            </Select>
          )}
          {q.kind === "choice" ? (
            <fieldset className="grid gap-1">
              <legend className="sr-only">Choices that fit</legend>
              {lines(q.optionsText).map((o) => (
                <label key={o} className="flex min-h-8 items-center gap-2 text-sm wrap-anywhere"><Checkbox checked={picked.includes(o)} onCheckedChange={(on) => onChange({ value: (on === true ? [...picked, o] : picked.filter((x) => x !== o)).join("\n") })} />{o}</label>
              ))}
              {!lines(q.optionsText).length && <p className="text-sm text-muted-foreground">Add choices to the question first.</p>}
            </fieldset>
          ) : c.op === "between" ? (
            <div className="flex items-center gap-2">
              <Input type="number" step="any" placeholder="Any" aria-label={"Smallest " + about} value={c.min} onChange={(e) => onChange({ min: e.target.value })} />
              <span className="text-sm text-muted-foreground">and</span>
              <Input type="number" step="any" placeholder="Any" aria-label={"Largest " + about} value={c.max} onChange={(e) => onChange({ max: e.target.value })} />
            </div>
          ) : c.op === "in" ? <Textarea rows={3} required aria-label={"Answers that fit " + about} placeholder="One per line" value={c.value} onChange={(e) => onChange({ value: e.target.value })} />
          : c.op === "email_domain" ? <Input required aria-label="Company domains" placeholder="example.com, example.org" value={c.value} onChange={(e) => onChange({ value: e.target.value })} />
          : c.op === "free_email" ? <p className="text-sm text-muted-foreground">Gmail, Outlook, Yahoo and the like.</p>
          : <Input required maxLength={200} type={q.kind === "number" ? "number" : "text"} step="any" aria-label={"Answer that fits " + about} value={c.value} onChange={(e) => onChange({ value: e.target.value })} />}
        </div>
      )}
    </div>
  );
}

function StepFields({ id, label, step, events, onChange }: { id: string; label: string; step: Step; events: EventType[]; onChange: (s: Step) => void }) {
  const set = (patch: Partial<Step>) => onChange({ ...step, ...patch });
  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-sm text-muted-foreground">{label}</span>
        <Select value={step.kind} onValueChange={(k) => set({ kind: k as Step["kind"] })}>
          <SelectTrigger className="min-w-0 flex-1" aria-label="What happens next"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(STEPS).map(([k, t]) => <SelectItem key={k} value={k}>{t.toLowerCase()}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {step.kind === "event" ? (
        <Select value={events.some((e) => e.id === step.event_type_id) ? step.event_type_id : ""} onValueChange={(v) => set({ event_type_id: v })}>
          <SelectTrigger className="w-full min-w-0 [&>span]:truncate" aria-label="Event type"><SelectValue placeholder={step.event_type_id ? "Deleted. Pick another event type" : "Pick an event type"} /></SelectTrigger>
          <SelectContent>{events.map((e) => <SelectItem key={e.id} value={e.id}>{e.title}{e.hidden ? " (hidden)" : ""}</SelectItem>)}</SelectContent>
        </Select>
      ) : step.kind === "url" ? (
        <>
          <Input type="url" required maxLength={500} aria-label="Page address" placeholder="https://" value={step.url} onChange={(e) => set({ url: e.target.value })} />
          <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={step.pass_answers} onCheckedChange={(c) => set({ pass_answers: c === true })} /><span>Add their answers to the address<span className="block text-muted-foreground">That site, and anyone who sees the address, can then read them.</span></span></label>
        </>
      ) : <Textarea id={"text-" + id} required rows={3} maxLength={1000} aria-label="Message" placeholder={step.kind === "message" ? "Thanks. Our guide has what you need." : "Thanks. We're not the right fit just now."} value={step.text} onChange={(e) => set({ text: e.target.value })} />}
    </div>
  );
}

type Tried = { matched_rule: number | null; goes_to: Action & { event_title?: string } };
/** The owner fills in the form as a visitor would, before or after saving. The server decides, exactly as it does for a real one. */
function TryIt({ qs, routing, rules, snapshot }: { qs: Draft[]; routing: () => object; rules: number; snapshot: string }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [got, setGot] = useState<{ text: string; why?: string; bad?: boolean } | null>(null);
  // What it said last may no longer be true.
  useEffect(() => setGot(null), [snapshot, answers]);
  const run = async () => {
    try {
      const { matched_rule, goes_to: g } = await act<Tried>("test_form", { ...routing(), answers });
      setGot({ text: g.kind === "event" ? "This visitor books " + g.event_title + "." : g.kind === "url" ? "This visitor opens " + g.url : "This visitor reads “" + g.text + "”", why: matched_rule ? "Rule " + matched_rule + " fits." : rules ? "No rule fits, or its event type isn't taking bookings." : undefined });
    } catch (e: any) { setGot({ text: e.message, bad: true }); }
  };
  if (!qs.length) return null;
  return (
    <section aria-labelledby="form-try" className="grid grid-cols-1 gap-3 rounded-lg bg-muted p-4">
      <div>
        <h3 id="form-try" className="font-semibold">Try it</h3>
        <p className="text-sm text-muted-foreground">Answer as a visitor would. Nothing is saved.</p>
      </div>
      {qs.map((q) => {
        const id = "try-" + q.id, v = answers[q.id] ?? "", set = (x: string) => setAnswers({ ...answers, [q.id]: x });
        return (
          <Field key={q.id} label={q.label || "Untitled question"} id={id}>
            {q.kind === "choice" ? (
              <Select value={v} onValueChange={set}><SelectTrigger id={id} className="w-full bg-background"><SelectValue placeholder="No answer" /></SelectTrigger><SelectContent>{[...new Set(lines(q.optionsText))].map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent></Select>
            ) : <Input id={id} className="bg-background" inputMode={q.kind === "number" ? "decimal" : undefined} value={v} onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); run(); } }} />}
          </Field>
        );
      })}
      <Button type="button" variant="outline" className="justify-self-start" onClick={run}>See where they go</Button>
      <div role="status" className="empty:hidden">{got && <p className={"text-sm wrap-anywhere " + (got.bad ? "text-destructive" : "")}><span className="font-medium">{got.text}</span>{got.why && <span className="block text-muted-foreground">{got.why}</span>}</p>}</div>
    </section>
  );
}
