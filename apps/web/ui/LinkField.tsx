import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Input } from "./input";
import { cn } from "./utils";

/** A link typed by its last part. The address sits before the field while both fit on one line; if they don't, the field stands alone with the
 * whole link under it. The address is never cut off, and it's read out with the field. */
export function LinkField({ id, prefix, value, className, "aria-describedby": describedBy, ...input }: ComponentProps<"input"> & { id: string; prefix: string; value: string }) {
  const [under, setUnder] = useState(false);
  const box = useRef<HTMLDivElement>(null), needed = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const check = () => setUnder(needed.current!.offsetWidth > box.current!.clientWidth);
    const watch = new ResizeObserver(check);
    watch.observe(box.current!);
    check();
    return () => watch.disconnect();
  }, [prefix, value]);
  const address = id + "-address", slash = prefix.indexOf("/"), site = prefix.slice(0, slash);
  return (
    <div className="relative grid min-w-0 gap-1.5">
      <div ref={box} className={cn("flex min-w-0 overflow-hidden rounded-md border border-input shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring dark:bg-input/30", className)}>
        {!under && <span id={address} className="flex shrink-0 items-center border-r bg-muted px-3 text-sm whitespace-nowrap text-muted-foreground">{prefix}</span>}
        <Input {...input} id={id} value={value} aria-describedby={[address, describedBy].filter(Boolean).join(" ")}
          className="min-w-0 flex-1 rounded-none border-0 shadow-none focus-visible:ring-0 dark:bg-transparent" />
      </div>
      {/* Lines break after a dot or a slash. A part breaks inside itself only when it's wider than the whole line. */}
      {under && (
        <p id={address} className="text-sm text-muted-foreground">
          {[...site.split(/(?<=\.)/), ...prefix.slice(slash).split(/(?<=\/)/), value].map((part, i) => <span key={i} className="inline-block max-w-full [overflow-wrap:anywhere]">{part}</span>)}
        </p>
      )}
      {/* The width both would take side by side, with room for 32 characters. Clipped, or a phone's page scrolls sideways to reach it. */}
      <span aria-hidden="true" className="invisible absolute top-0 left-0 size-0 overflow-hidden">
        <span ref={needed} className="flex w-max text-base whitespace-nowrap md:text-sm">
          <span className="border-r px-3 text-sm">{prefix}</span><span className="min-w-[32ch] px-3">{value}</span>
        </span>
      </span>
    </div>
  );
}
