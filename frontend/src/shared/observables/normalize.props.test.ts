// Property-based tests of IP validation and normalization. What the backend gives for the same values
// is checked by the parity corpus in classify.props.test.ts.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isValidIp, normalizeByRule } from "./normalize";

const SETTINGS = { seed: 20261003, numRuns: 300 };
const HEX = 16;

const group = fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 0xffff }));
const ipv6Groups = fc.oneof(
  fc.array(group, { minLength: 8, maxLength: 8 }),
  fc.tuple(group, group).map(([a, b]) => [0, 0, 0, 0, 0, 0xffff, a, b]), // IPv4-mapped
);

/** An IPv6 address written by hand: groups with or without leading zeros, one run of zero groups
 * maybe as "::", in any case. */
const ipv6Spelling = fc
  .tuple(ipv6Groups, fc.boolean(), fc.nat(8), fc.nat(8), fc.array(fc.boolean(), { minLength: 39, maxLength: 39 }))
  .map(([groups, padded, a, b, upper]) => {
    const hex = groups.map((g) => (padded ? g.toString(HEX).padStart(4, "0") : g.toString(HEX)));
    const [start, end] = [Math.min(a, b), Math.max(a, b)];
    const zeros = groups.slice(start, end).every((g) => g === 0) && end > start;
    const text = zeros ? `${hex.slice(0, start).join(":")}::${hex.slice(end).join(":")}` : hex.join(":");
    return Array.from(text, (c, i) => (upper[i] ? c.toUpperCase() : c)).join("");
  });
const address = fc.oneof(fc.ipV4(), ipv6Spelling);
const range = fc.tuple(address, fc.nat(128)).map(([a, p]) => `${a}/${a.includes(":") ? p : p % 33}`);
const ipLike = fc.oneof(
  fc.string({ unit: fc.constantFrom(...Array.from("0123456789abcdefABCDEF:./%x ")), maxLength: 45 }),
  address,
  range,
);

describe("IP properties", () => {
  it("reads every spelling of an address as one, and stores it in a form it reads", () => {
    fc.assert(
      fc.property(address, (value) => {
        const stored = normalizeByRule("ip", value);

        expect(isValidIp(value)).toBe(true);
        expect(isValidIp(stored)).toBe(true);
        expect(normalizeByRule("ip", stored)).toBe(stored);
        expect(stored).toBe(stored.toLowerCase());
      }),
      SETTINGS,
    );
  });

  it("stores every spelling of one IPv6 address the same way", () => {
    fc.assert(
      fc.property(ipv6Groups, (groups) => {
        const full = groups.map((g) => g.toString(HEX).padStart(4, "0")).join(":");
        const short = groups.map((g) => g.toString(HEX).toUpperCase()).join(":");

        expect(normalizeByRule("ip", short)).toBe(normalizeByRule("ip", full));
      }),
      SETTINGS,
    );
  });

  it("stores a range as its network, in a form it reads", () => {
    fc.assert(
      fc.property(range, (value) => {
        const stored = normalizeByRule("ip", value);

        expect(isValidIp(value)).toBe(true);
        expect(isValidIp(stored)).toBe(true);
        expect(normalizeByRule("ip", stored)).toBe(stored);
      }),
      SETTINGS,
    );
  });

  it("keeps a valid value valid, and anything else as written in lower case", () => {
    fc.assert(
      fc.property(ipLike, (value) => {
        const stored = normalizeByRule("ip", value);

        expect(isValidIp(stored)).toBe(isValidIp(value));
        expect(isValidIp(value) || stored === value.toLowerCase()).toBe(true);
      }),
      SETTINGS,
    );
  });
});
