// Nobody on the hosted copy is asked to set up a server. In the web app those words live in one file, which shows
// them only on your own copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const WORDS = /this server|the server's|\bnpm |redirect URI|_CLIENT_|TOKEN_KEY|Google Cloud/i;
// Screens only your own copy has: sign-in.tsx's set-up form, and the sign-in methods card, which is empty on hosted.
const OWN_ONLY = ["ui/self-host.tsx", "auth/SignIn.tsx", "account/SignInMethods.tsx"];
const web = new URL("../../apps/web/", import.meta.url);

test("no screen the hosted copy shows talks about setting up a server", () => {
  const found = (readdirSync(web, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("dist") && !OWN_ONLY.includes(f))
    .flatMap((f) => readFileSync(new URL(f, web), "utf8").split("\n")
      .flatMap((line, i) => (WORDS.test(line.replace(/ \/\/ .*/, "")) && !/^\s*(\/\/|\/?\*|\{\/\*)/.test(line) ? [`${f}:${i + 1}`] : [])));
  assert.deepEqual(found, []);
});
