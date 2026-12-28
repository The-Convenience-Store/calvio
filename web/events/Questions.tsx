import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Textarea } from "@/ui/textarea";
import { KINDS, type Question } from "../format";

export function Field({ label, id, hint, children }: { label: string; id: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A question being edited, with its choices and numbers as the owner typed them. The id is made here, so a form's rules can name a new question before it's saved. */
export type Draft = Omit<Question, "id" | "options" | "min" | "max"> & { id: string; optionsText: string; minText: string; maxText: string };
export const newId = () => "q_" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
export const lines = (text: string) => text.split("\n").map((o) => o.trim()).filter(Boolean);
export const toDraft = ({ options, min, max, ...q }: Question): Draft => ({ ...q, id: q.id ?? newId(), optionsText: (options ?? []).join("\n"), minText: String(min ?? ""), maxText: String(max ?? "") });
export const fromDraft = ({ optionsText, minText, maxText, ...q }: Draft): Question => ({ ...q, label: q.label.trim(), ...(q.kind === "choice" || q.kind === "many" ? { options: lines(optionsText) } : {}),
  ...(q.kind === "number" ? { min: minText === "" ? undefined : Number(minText), max: maxText === "" ? undefined : Number(maxText) } : {}) });

/** Up to 10 questions to add, order and remove. For event types and forms. */
export function QuestionList({ qs, setQs, kinds }: { qs: Draft[]; setQs: (qs: Draft[]) => void; kinds: Question["kind"][] }) {
  const update = (i: number, patch: Partial<Draft>) => setQs(qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: number) => { const n = [...qs]; [n[i], n[i + d]] = [n[i + d], n[i]]; setQs(n); };
  return (
    <>
      <ol className="grid grid-cols-1 gap-3">
        {qs.map((q, i) => (
          <li key={q.id} className="grid grid-cols-1 gap-3 rounded-lg border bg-card p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem]">
              <Input aria-label="Question" required maxLength={200} placeholder="What should we cover?" value={q.label}
                autoFocus={!q.label} onChange={(e) => update(i, { label: e.target.value })} />
              <Select value={q.kind} onValueChange={(k) => update(i, { kind: k as Question["kind"] })}>
                <SelectTrigger className="w-full" aria-label="Answer type"><SelectValue /></SelectTrigger>
                <SelectContent>{kinds.map((k) => <SelectItem key={k} value={k}>{KINDS[k]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {(q.kind === "choice" || q.kind === "many") && (
              <Field label="Choices" id={"opts-" + q.id} hint="One per line, at least two.">
                <Textarea id={"opts-" + q.id} rows={3} value={q.optionsText} onChange={(e) => update(i, { optionsText: e.target.value })} />
              </Field>
            )}
            {q.kind === "number" && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Smallest" id={"min-" + q.id}><Input id={"min-" + q.id} type="number" step="any" placeholder="Any" value={q.minText} onChange={(e) => update(i, { minText: e.target.value })} /></Field>
                <Field label="Largest" id={"max-" + q.id}><Input id={"max-" + q.id} type="number" step="any" placeholder="Any" value={q.maxText} onChange={(e) => update(i, { maxText: e.target.value })} /></Field>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1">
              <label className="mr-auto flex items-center gap-2 text-sm"><Checkbox checked={q.required} onCheckedChange={(c) => update(i, { required: c === true })} />Required</label>
              <Button type="button" variant="ghost" size="icon" aria-label="Move question up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label="Move question down" disabled={i === qs.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label="Remove question" className="text-destructive hover:text-destructive" onClick={() => setQs(qs.filter((_, j) => j !== i))}><X /></Button>
            </div>
          </li>
        ))}
      </ol>
      <Button type="button" variant="outline" className="h-auto min-h-9 max-w-full justify-self-start py-1.5 whitespace-normal" disabled={qs.length >= 10}
        onClick={() => setQs([...qs, { id: newId(), kind: "short", label: "", required: false, optionsText: "", minText: "", maxText: "" }])}>
        <Plus />Add a question
      </Button>
    </>
  );
}
