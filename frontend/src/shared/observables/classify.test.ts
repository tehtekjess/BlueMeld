import { afterEach, describe, expect, it, vi } from "vitest";
import vectors from "./classifier_vectors.json";
import {
  classify,
  invalidValue,
  isInternalName,
  labelFor,
  loadRecent,
  menu,
  normalize,
  rememberChoice,
  setInternalDomains,
  storable,
} from "./classify";
import { cleanSelection, keywordToken, refang, shape } from "./selection";

interface Vector {
  text: string;
  before?: string;
  header?: string;
  known?: Record<string, string[]>;
  recent?: Record<string, Record<string, number>>;
  internal_domains?: string[];
  internal_name?: boolean;
  top: string | null;
  value?: string;
  order?: string[];
}

describe("golden vectors (shared with tests/test_taxonomy.py)", () => {
  afterEach(() => setInternalDomains([]));

  for (const v of vectors as Vector[]) {
    it(`${JSON.stringify(v.text)}${v.before ? ` after ${JSON.stringify(v.before)}` : ""} -> ${v.top}`, () => {
      setInternalDomains(v.internal_domains ?? []);
      const got = classify(v.text, { before: v.before, header: v.header, known: v.known, recent: v.recent });
      const first = got[0];
      const top = first ? `${first.type}.${first.subtype}` : null;
      expect(top).toBe(v.top);
      if (v.value) expect(first?.value).toBe(v.value);
      if (v.order) expect(got.slice(0, v.order.length).map((c) => `${c.type}.${c.subtype}`)).toEqual(v.order);
      if (v.internal_name !== undefined) expect(isInternalName(v.text)).toBe(v.internal_name);
    });
  }
});

// The same cases as test_only_ip_values_are_checked_and_after_cleaning in backend/tests/test_taxonomy.py:
// the message is the backend's 422.
describe("refusing a value its type can't hold", () => {
  it.each<[string, string, string | null, string]>([
    ["ip", ' "10.4.2.300", ', "10.4.2.300 is not an IPv4 or IPv6 address, or a CIDR range", "an IP, cleaned first"],
    ["ip", "10[.]4[.]2[.]17", null, "a defanged IP"],
    ["domain", "10.4.2.300", null, "other types, which take any text"],
    ["no_such_type", "10.4.2.300", null, "an unknown type"],
  ])("checks %s %j: %j (%s)", (type, value, problem) => {
    expect(invalidValue(type, value)).toBe(problem);
  });
});

describe("menu", () => {
  it("puts the best group first and still offers every type", () => {
    const m = menu("d41d8cd98f00b204e9800998ecf8427e", { before: "ja3=" });
    expect(m[0]?.key).toBe("hash");
    expect(m[0]?.items[0]?.subtype).toBe("ja3");
    const all = m.flatMap((g) => g.items.map((i) => `${i.type}.${i.subtype}`));
    expect(all).toContain("ip.ipv4");
    expect(all).toContain("timestamp.iso");
  });
});

describe("normalize", () => {
  it("matches Python's ipaddress for common forms", () => {
    expect(normalize("ip", "10.4.2.5/24")).toBe("10.4.2.0/24");
    expect(normalize("ip", "2001:db8:0:0:1:0:0:1")).toBe("2001:db8::1:0:0:1");
    expect(normalize("ip", "2001:db8:0:1:1:1:1:1")).toBe("2001:db8:0:1:1:1:1:1");
    expect(normalize("ip", "FE80::1")).toBe("fe80::1");
  });
});

describe("reading a selection", () => {
  it.each([
    ["hxxp://evil[.]com", "http://evil.com"],
    ["hXXp://evil(.)com", "http://evil.com"],
    ["fxp://files{.}example[.]com", "ftp://files.example.com"],
    ["j.moreno[@]corp(.)example", "j.moreno@corp.example"],
    ["j.moreno(@)corp.example", "j.moreno@corp.example"],
    ["http[://]evil.com[:]8080", "http://evil.com:8080"],
    ["plain.example.com", "plain.example.com"],
  ])("refangs %j to %j", (text, expected) => {
    expect(refang(text)).toBe(expected);
  });

  it.each<[string | null | undefined, string]>([
    [null, ""],
    [undefined, ""],
    ["   ", ""],
    [' "evil[.]com" ', "evil.com"],
    ["WKS-FIN-07;;", "WKS-FIN-07"],
    ["evil.com,", "evil.com"],
    ["`whoami`", "whoami"],
    ["a,b", "a,b"],
  ])("cleans %j to %j", (text, expected) => {
    expect(cleanSelection(text)).toBe(expected);
  });

  // The same cases as test_clean_selection_strips_a_field_with_its_separator in
  // backend/tests/regression/test_taxonomy_selection.py.
  it.each([
    ['"evil[.]com",', "evil.com"],
    ["'WKS-FIN-07';", "WKS-FIN-07"],
    ['"evil.com" ,', "evil.com"],
    ['"evil.com,"', "evil.com"],
    ["`whoami`;,", "whoami"],
  ])("cleans the quotes from a field selected with its separator: %j (regression KD-48)", (text, expected) => {
    expect(cleanSelection(text)).toBe(expected);
  });

  it.each<[string | null | undefined, string]>([
    ["ja3=", "ja3"],
    ["tls.client ja3=", "ja3"],
    ['"ja3s": "', "ja3s"],
    ["User =  ", "user"],
    ["src_ip:[", "src_ip"],
    ["", ""],
    [null, ""],
    ["   ", ""],
  ])("reads the word before a selection in %j as %j", (before, expected) => {
    expect(keywordToken(before)).toBe(expected);
  });

  it.each([
    ["d41d8cd98f00b204e9800998ecf8427e", "hex32"],
    ["10.4.2.5", "digits-dots"],
    ["https://evil.com/a", "url"],
    ["j.moreno@corp.example", "at"],
    ["CORP\\j.moreno", "backslash"],
    ["Invoice 4471 overdue", "spaced"],
    ["evil.com", "dotted"],
    ["fe80::1", "colon"],
    ["svc-backup", "word"],
  ])("gives %j the shape %s", (text, expected) => {
    expect(shape(text)).toBe(expected);
  });
});

describe("classifying with context", () => {
  it("keeps to one type when asked", () => {
    const got = classify("d41d8cd98f00b204e9800998ecf8427e", { onlyType: "hash" });

    expect(new Set(got.map((c) => c.type))).toEqual(new Set(["hash"]));
  });

  it("ranks by a keyword in the column header", () => {
    expect(classify("d41d8cd98f00b204e9800998ecf8427e", { header: "ja3s" })[0]?.subtype).toBe("ja3s");
  });

  it("ranks a value already known as a type, whatever its subtype", () => {
    expect(classify("svc-backup", { known: { "svc-backup": ["user"] } })[0]?.type).toBe("user");
  });

  it("finds nothing in an empty selection", () => {
    expect(menu("").flatMap((g) => g.items.filter((i) => i.score > 0))).toEqual([]);
  });
});

describe("the organization's internal domains", () => {
  afterEach(() => setInternalDomains([]));

  it("ranks a name under one a host, as the server does", () => {
    setInternalDomains(["Halcyon.test"]);

    expect(classify("fs-port-03.halcyon.test")[0]).toMatchObject({ type: "host", subtype: "fqdn" });
  });

  it("leaves the name a domain without them", () => {
    expect(classify("fs-port-03.halcyon.test")[0]).toMatchObject({ type: "domain", subtype: "fqdn" });
  });

  it.each([
    ["web01.corp.local", true],
    ["fs-port-03.halcyon.test", true],
    ["fs-port-03.halcyon.test.", true],
    ["halcyon.test", false],
    ["nothalcyon.test", false],
  ])("reads %s as internal: %s", (name, internal) => {
    setInternalDomains(["halcyon.test"]);

    expect(isInternalName(name)).toBe(internal);
  });
});

describe("type names", () => {
  it.each<[string, string | null | undefined, string]>([
    ["ip", "ipv4", "IPv4"],
    ["ip", null, "IP address"],
    ["ip", "no-such-subtype", "IP address"],
    ["no-such-type", "x", "no-such-type"],
  ])("labels %s.%s as %j", (type, subtype, expected) => {
    expect(labelFor(type, subtype)).toBe(expected);
  });

  it.each([
    ["ip", true],
    ["timestamp", false],
    ["no-such-type", false],
  ])("keeps observables of type %s: %s", (type, expected) => {
    expect(storable(type)).toBe(expected);
  });
});

describe("remembered choices", () => {
  const HASH = "d41d8cd98f00b204e9800998ecf8427e";

  it("start empty", () => {
    expect(loadRecent()).toEqual({});
  });

  it("count each choice by the value's shape", () => {
    rememberChoice(` "${HASH}" `, "hash", "ja3");

    expect(loadRecent()).toEqual({ hex32: { "hash.ja3": 1 } });
  });

  it("rank the remembered type first once chosen often enough", () => {
    localStorage.setItem("bluemeld.tag.recent", JSON.stringify({ hex32: { "hash.ja3s": 2 } }));

    rememberChoice(HASH, "hash", "ja3s");

    expect(classify(HASH, { recent: loadRecent() })[0]?.subtype).toBe("ja3s");
  });

  it("count at most ten uses", () => {
    localStorage.setItem("bluemeld.tag.recent", JSON.stringify({ hex32: { "hash.ja3": 10 } }));

    rememberChoice(HASH, "hash", "ja3");

    expect(loadRecent()).toEqual({ hex32: { "hash.ja3": 10 } });
  });

  it("are forgotten when what is stored is not JSON", () => {
    localStorage.setItem("bluemeld.tag.recent", "{not json");

    expect(loadRecent()).toEqual({});
  });

  it("are not needed when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("The operation is insecure.");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("The operation is insecure.");
    });

    rememberChoice(HASH, "hash", "ja3");

    expect(loadRecent()).toEqual({});
    expect(classify(HASH)[0]?.subtype).toBe("md5");
  });
});
