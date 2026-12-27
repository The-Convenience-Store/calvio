import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { config } from "./api";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { reloadForNewBuild } from "./format";

// Vite fires this when a lazy screen's file is gone, which happens to a page left open across a deploy.
addEventListener("vite:preloadError", () => reloadForNewBuild(sessionStorage, () => location.reload()));

// The sign-in screen and the dashboard never show together, so each loads only its own code.
const SignIn = lazy(() => import("./auth/SignIn").then((m) => ({ default: m.SignIn })));
const Dashboard = lazy(() => import("./Dashboard").then((m) => ({ default: m.Dashboard })));

createRoot(document.getElementById("root")!).render(
  <StrictMode><ErrorBoundary><Suspense>{config.page === "signin" ? <SignIn /> : <Dashboard />}</Suspense></ErrorBoundary></StrictMode>,
);
