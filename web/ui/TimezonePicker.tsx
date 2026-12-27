import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Input } from "./input";
import { Label } from "./label";
import { cn } from "./utils";
import { cityOf, sameZone, search, timeIn, zoneName } from "./zones";

/** A timezone picked by city or country. The value changes only when somebody picks another place. */
export function TimezonePicker({ id, value, onChange, hour12 }: { id: string; value: string; onChange: (zone: string) => void; hour12: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [, tick] = useState(0);
  const button = useRef<HTMLButtonElement>(null), back = useRef(false);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 20_000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!open && back.current) { back.current = false; button.current?.focus(); } }, [open]);

  const found = open ? search(query, value) : [];
  const active = found[Math.min(at, found.length - 1)];
  useEffect(() => { if (active) document.getElementById(id + "-" + active)?.scrollIntoView({ block: "nearest" }); }, [active, id]);
  const show = () => { setQuery(""); setAt(0); setOpen(true); };
  const close = () => { back.current = true; setOpen(false); };
  const pick = (zone: string) => { if (!value || !sameZone(zone, value)) onChange(zone); close(); };
  const onKey = (e: React.KeyboardEvent) => {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: found.length - 1 }[e.key];
    if (to !== undefined) setAt(Math.max(0, Math.min(to, found.length - 1)));
    else if (e.key === "Enter") { if (active) pick(active); }
    else if (e.key === "Escape") close();
    else return;
    // Escape closes the list, not the dialog around it, and Enter doesn't send the form.
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="grid min-w-0 gap-2">
      <Label id={id + "-label"} htmlFor={id}>Timezone</Label>
      {!open ? (
        <button ref={button} id={id} type="button" aria-haspopup="listbox" aria-expanded={false} aria-labelledby={`${id}-label ${id}`} onClick={show}
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); show(); } }}
          className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input px-3 text-left text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring dark:bg-input/30">
          <span className="truncate">{value ? `${cityOf(value)}, ${timeIn(value, hour12)}` : "Search a city or country"}</span>
          <ChevronDown className="size-4 shrink-0 opacity-50" aria-hidden />
        </button>
      ) : (
        <div className="grid gap-1" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
          <Input id={id} autoFocus role="combobox" aria-expanded aria-controls={id + "-list"} aria-autocomplete="list" aria-activedescendant={active && id + "-" + active}
            autoComplete="off" spellCheck={false} placeholder="Search a city or country" value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} onKeyDown={onKey} />
          <ul id={id + "-list"} role="listbox" aria-labelledby={id + "-label"} tabIndex={-1} hidden={!found.length} className="max-h-72 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
            {found.map((z) => (
              <li key={z} id={id + "-" + z} role="option" aria-selected={z === active} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(z)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-sm hover:bg-accent", z === active && "bg-accent text-accent-foreground")}>
                <span className="grid min-w-0 flex-1"><span className="truncate">{cityOf(z)}</span><span className="truncate text-xs text-muted-foreground">{zoneName(z)}</span></span>
                <span className="shrink-0 tabular-nums">{timeIn(z, hour12)}</span>
                <Check className={cn("size-4 shrink-0", value && sameZone(z, value) ? "" : "invisible")} aria-hidden />
                {value && sameZone(z, value) && <span className="sr-only">chosen now</span>}
              </li>
            ))}
          </ul>
          <p role="status" className={cn("text-sm text-muted-foreground", found.length && "sr-only")}>{found.length ? `${found.length} places` : "Search a city or country"}</p>
        </div>
      )}
    </div>
  );
}
