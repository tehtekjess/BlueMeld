import { describe, expect, it } from "vitest";
import { isValidIp, normalizeByRule } from "./normalize";

describe("normalizing an IP address (as Python's ipaddress writes it)", () => {
  it.each([
    ["an IPv4 address as it is", "10.4.2.5", "10.4.2.5"],
    ["a CIDR range to its network", "10.4.2.5/24", "10.4.2.0/24"],
    ["a /32 to the address itself", "10.4.2.5/32", "10.4.2.5/32"],
    ["a /0 to everything", "10.4.2.5/0", "0.0.0.0/0"],
    ["a /1 to its half", "200.1.1.1/1", "128.0.0.0/1"],
    ["a prefix past 32 as written", "10.4.2.5/33", "10.4.2.5/33"],
    ["a negative prefix as written", "10.4.2.5/-1", "10.4.2.5/-1"],
    ["a prefix that is no number as written", "10.4.2.5/x", "10.4.2.5/x"],
    ["an IPv6 range already at its network, in lower case", "2001:DB8::/32", "2001:db8::/32"],
    ["an octet past 255 in lower case", "256.1.1.1", "256.1.1.1"],
    ["an IPv6 address with its zeros compressed", "2001:0DB8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
    ["every zero to ::", "0:0:0:0:0:0:0:0", "::"],
    ["the loopback", "0:0:0:0:0:0:0:1", "::1"],
    ["the longest run of zeros", "1:0:0:2:0:0:0:3", "1:0:0:2::3"],
    ["the first of two equal runs", "1:0:0:2:3:0:0:4", "1::2:3:0:0:4"],
    ["a single zero group not compressed", "1:0:2:3:4:5:6:7", "1:0:2:3:4:5:6:7"],
    ["a :: that stands for one group, written out", "1:2:3:4:5:6:7::", "1:2:3:4:5:6:7:0"],
    ["a :: that stands for nothing, as written", "1:2:3:4:5:6:7:8::", "1:2:3:4:5:6:7:8::"],
    ["two ::, as written", "1::2::3", "1::2::3"],
    ["too many groups, as written", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7:8:9"],
    ["a group that is not hex, in lower case", "G::1", "g::1"],
    ["an IPv4-mapped address in lower case", "::FFFF:10.0.0.1", "::ffff:10.0.0.1"],
  ])("keeps %s", (_name, value, expected) => {
    expect(normalizeByRule("ip", value)).toBe(expected);
  });

  // The same cases as test_normalize_reduces_a_range_to_its_network in backend/tests/test_taxonomy.py.
  it.each([
    ["2001:DB8:0:0::1/64", "2001:db8::/64"],
    ["2001:db8:0:1:ffff::1/56", "2001:db8::/56"],
    ["2001:db8:abcd:12ff::/62", "2001:db8:abcd:12fc::/62"],
    ["2001:db8::1/128", "2001:db8::1/128"],
    ["2001:db8::1/0", "::/0"],
    ["2001:db8::1/129", "2001:db8::1/129"],
    ["2001:db8::1/x", "2001:db8::1/x"],
    ["10.4.2.5/", "10.4.2.5/"],
    ["10.4.2.5/24/8", "10.4.2.5/24/8"],
    ["10.4.2.5/+8", "10.4.2.5/+8"],
    ["10.4.2.5/ 24", "10.4.2.5/ 24"],
    ["10.4.2.5/024", "10.4.2.0/24"],
  ])("reduces the range %j to its network, as the backend stores it (regression KD-49)", (value, expected) => {
    expect(normalizeByRule("ip", value)).toBe(expected);
  });
});

// The same forms as test_an_ip_is_an_address_or_a_cidr_range and test_anything_else_is_not_an_ip in
// backend/tests/test_taxonomy.py (the backend's `validation.is_ip`).
describe("telling an IP value from anything else", () => {
  it.each([
    "10.4.2.17",
    "0.0.0.0",
    "255.255.255.255",
    "10.4.2.0/24",
    "10.4.2.7/24",
    "10.4.2.5/024",
    "10.4.2.0/0",
    "10.4.2.7/32",
    "2001:db8::1",
    "2001:DB8::1",
    "2001:0db8:0000:0000:0000:0000:0000:0001",
    "::",
    "::1",
    "1::",
    "1:2:3:4:5:6:7::",
    "::2:3:4:5:6:7:8",
    "2001:db8::/32",
    "2001:db8::1/64",
    "2001:db8::1/128",
  ])("takes %j: an address, or a CIDR range (host bits allowed)", (value) => {
    expect(isValidIp(value)).toBe(true);
  });

  it.each([
    "10.4.2.300",
    "10.4.2",
    "10.4.2.1.5",
    "010.4.2.1",
    "10.4.2.-1",
    "10.4.2.0/33",
    "10.4.2.0/",
    "10.4.2.0/24/8",
    "10.4.2.0/+8",
    "10.4.2.0/ 24",
    "10.4.2.0/255.255.255.0",
    "2001:db8::1::1",
    "2001:db8:1",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7:8::",
    "12345::1",
    "2001:db8::g",
    ":1::2",
    "1::2:",
    "2001:db8::/129",
    "fe80::1%eth0",
    "::ffff:10.0.0.1",
    "evil.com",
    "",
  ])("refuses %j", (value) => {
    expect(isValidIp(value)).toBe(false);
  });
});

describe("normalizing other values", () => {
  it.each([
    ["domain", "Evil.COM.", "evil.com"],
    ["domain", "evil.com..", "evil.com"],
    ["host", "wks-fin-07", "WKS-FIN-07"],
    ["host", "Web01.Corp.Local.", "web01.corp.local"],
    ["user", "corp\\J.Moreno", "CORP\\j.moreno"],
    ["user", "corp\\svc\\Backup", "CORP\\svc\\backup"],
    ["user", "J.Moreno", "j.moreno"],
    ["user", "\\Admin", "\\admin"],
    ["url", "HTTPS://Evil.Example.COM/Path?Q=A", "https://evil.example.com/Path?Q=A"],
    ["url", "Evil.Example.COM/Path", "Evil.Example.COM/Path"],
    ["url", "hxxp://Evil.COM", "hxxp://evil.com"],
    ["lower", "D41D8CD9", "d41d8cd9"],
    ["upper", "cve-2023-4966", "CVE-2023-4966"],
    ["mac", "00-1A-2B-3C-4D-5E", "00:1a:2b:3c:4d:5e"],
    ["mac", "00:1A:2B:3C:4D:5E", "00:1a:2b:3c:4d:5e"],
    ["trim", "Invoice 4471 Overdue", "Invoice 4471 Overdue"],
    ["no-such-rule", "Kept As Is", "Kept As Is"],
  ])("by the %s rule, %j becomes %j", (rule, value, expected) => {
    expect(normalizeByRule(rule, value)).toBe(expected);
  });

  it.each([
    ["001A.2B3C.4D5E", "00:1a:2b:3c:4d:5e"],
    ["001a2b3c4d5e", "00:1a:2b:3c:4d:5e"],
    ["001A.2B3C.4D5", "001a.2b3c.4d5"],
  ])("regression: a MAC written %j is stored as %j, as the backend stores it", (value, expected) => {
    expect(normalizeByRule("mac", value)).toBe(expected);
  });
});
