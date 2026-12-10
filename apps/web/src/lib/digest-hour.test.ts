import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { digestHourOptions, localMinutesToUtcHour, utcHourToLocalMinutes } from "./digest-hour.ts";

describe("digest hour", () => {
  it("converts west of UTC (New York, UTC-5 = +300)", () => {
    assert.equal(utcHourToLocalMinutes(14, 300), 9 * 60);
    assert.equal(utcHourToLocalMinutes(2, 300), 21 * 60);
    assert.equal(localMinutesToUtcHour(9 * 60, 300), 14);
    assert.equal(localMinutesToUtcHour(21 * 60, 300), 2);
  });

  it("converts east of UTC (Tokyo, UTC+9 = -540)", () => {
    assert.equal(utcHourToLocalMinutes(20, -540), 5 * 60);
    assert.equal(localMinutesToUtcHour(5 * 60, -540), 20);
  });

  it("shows half-hour zones exactly and rounds when choosing", () => {
    // India UTC+5:30 = -330
    assert.equal(utcHourToLocalMinutes(3, -330), 8 * 60 + 30);
    assert.equal(localMinutesToUtcHour(9 * 60, -330), 4);
  });

  it("round-trips every hour for whole-hour zones", () => {
    for (const offset of [-540, 0, 300, 480]) {
      for (let h = 0; h < 24; h++) {
        assert.equal(localMinutesToUtcHour(utcHourToLocalMinutes(h, offset), offset), h);
      }
    }
  });

  it("lists 24 options in local clock order", () => {
    const options = digestHourOptions(300);
    assert.equal(options.length, 24);
    assert.equal(options[0]!.label, "00:00");
    assert.equal(options[0]!.utcHour, 5);
    assert.equal(options[23]!.label, "23:00");
  });
});
