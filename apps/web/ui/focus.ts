import { useRef } from "react";

/** Where focus should go when a dialog closes: the element that had it before it opened, if still on the page. */
export function returnTarget(opener: Element | null): HTMLElement | null {
  if (!opener || !opener.isConnected || opener === opener.ownerDocument.body) return null;
  return opener as HTMLElement;
}

type Handlers = { onOpenAutoFocus?: (e: Event) => void; onCloseAutoFocus?: (e: Event) => void };

/**
 * Radix only returns focus to a <Trigger>, so dialogs opened from state sent it to <body> (WCAG 2.4.3).
 * Radix fires onOpenAutoFocus before moving focus in, so the opener still has focus there.
 */
export function useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus }: Handlers) {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus(e: Event) {
      opener.current = document.activeElement;
      onOpenAutoFocus?.(e);
    },
    onCloseAutoFocus(e: Event) {
      onCloseAutoFocus?.(e);
      const target = returnTarget(opener.current);
      opener.current = null;
      if (e.defaultPrevented || !target) return;
      e.preventDefault();
      target.focus();
    },
  };
}
