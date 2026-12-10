import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fromRawAmount, shareOfRaw, toRawAmount } from "./amount.ts";

describe("raw token amounts", () => {
  it("converts decimals exactly", () => {
    assert.equal(toRawAmount("12.5", 6), "12500000");
    assert.equal(toRawAmount("0.000001", 6), "1");
    assert.equal(toRawAmount("1", 9), "1000000000");
    assert.equal(toRawAmount("123456789.123456789", 9), "123456789123456789");
  });

  it("reads a single comma as the decimal mark and rejects ambiguous input", () => {
    assert.equal(toRawAmount("1,5", 6), "1500000");
    assert.equal(toRawAmount("1,000.5", 6), null);
    assert.equal(toRawAmount("1,000,000", 6), null);
  });

  it("rejects invalid, zero and over-precise amounts", () => {
    assert.equal(toRawAmount("", 6), null);
    assert.equal(toRawAmount(".", 6), null);
    assert.equal(toRawAmount("0", 6), null);
    assert.equal(toRawAmount("abc", 6), null);
    assert.equal(toRawAmount("0.0000001", 6), null);
  });

  it("formats back and takes shares rounding down", () => {
    assert.equal(fromRawAmount("12500000", 6), "12.5");
    assert.equal(fromRawAmount("1", 6), "0.000001");
    assert.equal(fromRawAmount("5", 0), "5");
    assert.equal(shareOfRaw("1000", 0.25), "250");
    assert.equal(shareOfRaw("999", 1 / 3), "332");
  });
});
