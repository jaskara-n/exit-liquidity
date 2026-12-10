import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { subscriptionBody, urlBase64ToUint8Array } from "./push.ts";

describe("push helpers", () => {
  it("decodes url-safe base64 with missing padding", () => {
    assert.deepEqual([...urlBase64ToUint8Array("-_8")], [251, 255]);
    assert.deepEqual([...urlBase64ToUint8Array("AQID")], [1, 2, 3]);
  });

  it("keeps only endpoint and keys, and rejects incomplete subscriptions", () => {
    assert.deepEqual(
      subscriptionBody({ endpoint: "https://x", keys: { p256dh: "a", auth: "b" } }),
      { endpoint: "https://x", keys: { p256dh: "a", auth: "b" } },
    );
    assert.equal(subscriptionBody({ endpoint: "https://x" }), null);
  });
});
