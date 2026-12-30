// The guest pages' own scripts are text inside templates, so the typecheck never sees them. A name that isn't defined
// anywhere only shows when a guest presses the button, and then nothing happens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBED_JS } from "./embed.ts";
import { scriptWords } from "./words.ts";

/** Every inline script in a source file, with what the server fills in replaced by a stand-in. */
function scripts(source: string) {
  return source.split("<script>\n").slice(1).map((rest) => {
    const text = rest.slice(0, rest.indexOf("</script>"));
    let out = "";
    for (let i = 0; i < text.length; i++) {
      if (!text.startsWith("${", i)) { out += text[i]; continue; }
      let depth = 1;
      for (i += 2; depth; i++) depth += text[i] === "{" ? 1 : text[i] === "}" ? -1 : 0;
      i--;
      out += "FILLED";
    }
    return new Function("return `" + out + "`")() as string;
  });
}

test("no guest page script uses a name that isn't defined", () => {
  const dir = mkdtempSync(join(tmpdir(), "page-scripts-"));
  try {
    const read = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");
    const found = scripts(read("page.ts"));
    assert.ok(found.length >= 7, `${found.length} scripts`);
    // The framed pages' script, the robot check's page and what stands in for it on an owner's own address, and the script owners paste.
    const shim = read("../index.ts").match(/const shim = `([\s\S]*?)`;/)![1], more = [read("embed.ts"), read("../index.ts"), `<script>\n${shim}</script>`].flatMap(scripts);
    assert.equal(more.length, 3);
    found.push(...more, EMBED_JS);
    // As served, with the words in front. `turnstile` comes from the robot check's own script.
    const files = found.map((js, i) => { const f = join(dir, `page${i}.js`); writeFileSync(f, `export {};\n/** @type {any} */ var FILLED, turnstile;\n${scriptWords(js)}${js}`); return f; });
    const { stdout } = spawnSync(process.execPath, [join(import.meta.dirname, "../../node_modules/typescript/bin/tsc"), "--noEmit", "--allowJs", "--checkJs", "--strict", "false", "--target", "esnext", "--lib", "esnext,dom,dom.iterable", "--ignoreConfig", ...files], { encoding: "utf8" });
    // Unknown names (258x and 259x are ones TypeScript knows from elsewhere, such as `$` or `process`; 18004 is `{ name }` with no such name), broken syntax, or the check itself refusing to run.
    const missing = stdout.split("\n").filter((l) => /^error|error TS(2304|2552|25[89]\d|18004|1\d{3}):/.test(l));
    assert.deepEqual(missing, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
