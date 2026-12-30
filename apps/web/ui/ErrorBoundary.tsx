import { Component, type ReactNode } from "react";
import { Button } from "@/ui/button";

/** Shown in place of a screen that failed to load or broke, so the page is never just blank. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <LoadFailed onRetry={() => location.reload()} label="Reload" />;
  }
}

export function LoadFailed({ onRetry, label }: { onRetry: () => void; label: string }) {
  return (
    <div role="alert" className="grid min-h-96 place-content-center justify-items-center gap-4 p-6 text-center">
      <div className="grid gap-1">
        <p className="text-lg font-semibold">This page didn't load</p>
        <p className="text-muted-foreground">Check your connection, then try again.</p>
      </div>
      <Button onClick={onRetry}>{label}</Button>
    </div>
  );
}
