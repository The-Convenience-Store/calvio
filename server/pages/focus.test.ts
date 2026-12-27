import { test } from "node:test";
import assert from "node:assert/strict";
import { returnTarget } from "../../web/ui/focus.ts";

test("a closing dialog hands focus back to its opener, never to the page body", () => {
  const body = { isConnected: true } as Element & { ownerDocument: { body: Element } };
  const doc = { body };
  Object.assign(body, { ownerDocument: doc });
  const button = { isConnected: true, ownerDocument: doc } as unknown as Element;
  assert.equal(returnTarget(button), button);
  assert.equal(returnTarget(null), null, "nothing had focus");
  assert.equal(returnTarget(body), null, "the body is not a place to return to");
  assert.equal(returnTarget({ isConnected: false, ownerDocument: doc } as unknown as Element), null, "the opener left the page");
});
