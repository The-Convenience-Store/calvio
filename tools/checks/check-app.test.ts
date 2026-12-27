import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// Runs tools/check-app.sh against a local server that answers with `reply`.
async function check(reply: (req: IncomingMessage, res: ServerResponse) => void, env: Record<string, string> = {}) {
  const server = createServer(reply).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await new Promise<{ ok: boolean; out: string }>((done) =>
      execFile("sh", ["tools/check-app.sh", url, "https://account.example"], { env: { ...process.env, CHECK_TRIES: "2", CHECK_DELAY: "0", ...env } },
        (err, stdout) => done({ ok: !err, out: stdout })));
  } finally {
    server.close();
  }
}

const to = (Location: string) => (_: IncomingMessage, res: ServerResponse) => { res.writeHead(302, { Location }).end(); };
const signIn = to("https://account.example/authorize?client_id=booking-web");
const accessWall = (_: IncomingMessage, res: ServerResponse) => {
  res.writeHead(302, { Location: "https://sample-q7x.cloudflareaccess.com/cdn-cgi/access/login/booking-api-staging" }).end();
};

test("a redirect to Cloudflare Access's sign-in fails the check, with what to add", async () => {
  const r = await check(accessWall);
  assert.equal(r.ok, false);
  assert.match(r.out, /CF_ACCESS_CLIENT_ID/);
});

test("the Access service token is sent, so the app itself answers", async () => {
  const r = await check((req, res) => {
    if (req.headers["cf-access-client-id"] !== "id.access" || req.headers["cf-access-client-secret"] !== "s3cret") return accessWall(req, res);
    signIn(req, res);
  }, { CF_ACCESS_CLIENT_ID: "id.access", CF_ACCESS_CLIENT_SECRET: "s3cret" });
  assert.equal(r.ok, true);
});

test("only a redirect to this account address's sign-in passes", async () => {
  assert.equal((await check(signIn)).ok, true);
  for (const code of [200, 403, 404, 500]) assert.match((await check((_, res) => res.writeHead(code).end())).out, new RegExp(`answered ${code}`));
  for (const url of ["/dashboard", "https://other.example/authorize?x", "https://account.example.evil.example/authorize?x"]) assert.equal((await check(to(url))).ok, false, url);
});
