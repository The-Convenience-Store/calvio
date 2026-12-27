import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The owner dashboard. Built into web/dist/app, which the Worker serves at /app.
export default defineConfig({
  root: "web",
  base: "/app/",
  // Cloudflare reads _headers only at the top of the folder it serves, one above the app's.
  plugins: [react(), tailwindcss(), { name: "headers", writeBundle: () => copyFileSync("web/_headers", "web/dist/_headers") }],
  resolve: { alias: { "@": fileURLToPath(new URL("./web", import.meta.url)) } },
  build: { outDir: "dist/app", emptyOutDir: true },
});
