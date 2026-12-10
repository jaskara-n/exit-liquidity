import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assertPublicEndpoint, isPrivateAddress } from "./push-target.ts";

describe("push endpoints", () => {
  it("recognises private, loopback and link-local addresses", () => {
    for (const a of [
      "10.0.0.5",
      "127.0.0.1",
      "172.20.1.1",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "fd00::1",
      "::ffff:10.1.2.3",
    ]) {
      assert.equal(isPrivateAddress(a), true, a);
    }
    for (const a of ["142.250.80.42", "17.57.146.20", "2607:f8b0:4005::200e"]) {
      assert.equal(isPrivateAddress(a), false, a);
    }
  });

  it("refuses endpoints that are not public HTTPS hosts", async () => {
    const resolveTo = (address: string) => async () => [{ address }];
    await assertPublicEndpoint("https://fcm.googleapis.com/fcm/send/x", resolveTo("142.250.80.42"));
    await assert.rejects(
      assertPublicEndpoint("http://fcm.googleapis.com/x", resolveTo("142.250.80.42")),
    );
    await assert.rejects(assertPublicEndpoint("https://push.internal/x", resolveTo("10.0.0.7")));
    await assert.rejects(
      assertPublicEndpoint("https://169.254.169.254/latest", resolveTo("1.1.1.1")),
    );
  });
});
