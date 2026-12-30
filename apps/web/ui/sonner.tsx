import { Toaster as Sonner, type ToasterProps } from "sonner"

// Follows the system's light or night mode, like the rest of the app.
const Toaster = (props: ToasterProps) => (
  <Sonner
    theme="system"
    className="toaster group"
    style={{ "--normal-bg": "var(--popover)", "--normal-text": "var(--popover-foreground)", "--normal-border": "var(--border)" } as React.CSSProperties}
    {...props}
  />
)

export { Toaster }
