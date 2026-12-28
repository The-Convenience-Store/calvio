// npm run dev: builds the owner app, then rebuilds it on every change while the local server runs. The same on Windows, Mac and Linux.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const env = { ...process.env }; // before Vite sets NODE_ENV to production, which the server would build the Worker with
await build();

const wrangler = fileURLToPath(import.meta.resolve("wrangler"));
const server = spawn(process.execPath, ["--no-warnings", wrangler, "dev", "--test-scheduled", ...process.argv.slice(2)], { stdio: "inherit", env });
server.on("exit", (code) => process.exit(code ?? 1));

// Ctrl+C reaches the server too. Wait for it to stop, then end with it.
process.on("SIGINT", () => {});
for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(1));
process.on("exit", () => server.kill());

await build({ logLevel: "warn", build: { watch: {} } });
