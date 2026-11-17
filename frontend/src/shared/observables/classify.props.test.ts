// Property-based tests of the classifier, and its parity with the backend's. The corpus
// (parity_vectors.json, written by backend/scripts/write_parity_vectors.py) records what the backend
// makes of a fixed set of tricky selections; backend/tests/test_props_taxonomy.py keeps it true.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import parityJson from "./parity_vectors.json";
import { classify, invalidValue, knownIndex, normalize, taxonomy, type Known } from "./classify";
import { cleanSelection, keywordToken, refang, shape } from "./selection";

interface ParityCase {
  text: string;
  before?: string;
  header?: string;
  known?: Known;
  clean: string;
  shape: string;
  token: string;
  candidates: [string, number, string][];
  /** By `normalize_types`; null where the value is the cleaned selection. */
  normalized: (string | null)[];
  ip_problem: string | null;
}

interface ParityCorpus {
  normalize_types: string[];
  cases: ParityCase[];
}

const parity = parityJson as unknown as ParityCorpus;
const SETTINGS = { seed: 20261003, numRuns: 300 };

/** Characters that trip up text handling: whitespace only one of Python and JavaScript counts as such,
 * case mappings that change a string's length, characters outside the BMP, quotes and separators. */
const TRICKY = Array.from(
  " \t\n\r\x0b\x0c\x1c\x1f\x85\xa0\u1680\u2028\u2029\u202f\u3000\ufeff\u200b" +
    "\"'`,;:./\\@[](){}<>%-_=+?#" +
    "aZ09İıßΣςﬁÅé\u0301שلم中😀𝔘",
);
/** Words a selection may be that every JavaScript object has as a property. */
const PROTOTYPE_WORDS = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "CONSTRUCTOR"];
const text = fc.oneof(
  fc.string({ unit: fc.constantFrom(...TRICKY), maxLength: 40 }),
  fc.string({ unit: "binary", maxLength: 20 }),
  fc.constantFrom(...PROTOTYPE_WORDS),
);
const typeKeys = fc.constantFrom(...taxonomy.types.map((t) => t.key), "x_unknown_custom");
const label = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,8}[a-z0-9])?$/);
const tld = fc.constantFrom(...taxonomy.public_tlds, ...taxonomy.internal_tlds);
const domain = fc.tuple(fc.array(label, { minLength: 1, maxLength: 3 }), tld).map(([ls, t]) => [...ls, t].join("."));
const url = fc
  .tuple(fc.constantFrom("http", "https", "ftp"), domain, fc.constantFrom("", "/", "/a/B.php", "?q=1"))
  .map(([scheme, host, rest]) => `${scheme}://${host}${rest}`);
const email = fc.tuple(label, domain).map(([user, host]) => `${user}@${host}`);
const observable = fc.oneof(domain, url, email, fc.ipV4());

/** How a mark is defanged: a dot, an @, "://" and ":". */
const DEFANGED: readonly (readonly [string, readonly string[]])[] = [
  ["://", ["://", "[://]"]],
  [".", [".", "[.]", "(.)", "{.}"]],
  ["@", ["@", "[@]", "(@)"]],
  [":", [":", "[:]"]],
];
const marks = new RegExp(DEFANGED.map(([m]) => m.replace(/[./]/g, "\\$&")).join("|"), "g");

/** `value` with each mark defanged by the choice at the same index (cycling), and http/ftp maybe x'ed. */
function defang(value: string, choices: number[], xScheme: boolean): string {
  let i = 0;
  const marked = value.replace(marks, (mark) => {
    const forms = DEFANGED.find(([m]) => m === mark)?.[1] ?? [mark];
    const choice = choices[i++ % Math.max(choices.length, 1)] ?? 0;
    return forms[choice % forms.length] ?? mark;
  });
  return xScheme ? marked.replace(/^http/, "hxxp").replace(/^ftp/, "fxp") : marked;
}

const defanged = fc
  .tuple(observable, fc.array(fc.nat(), { maxLength: 8 }), fc.boolean())
  .map(([value, choices, x]) => [value, defang(value, choices, x)] as const);
const wrapped = fc
  .tuple(defanged, fc.constantFrom("", " ", '"', "'", '" "', "\t'"), fc.constantFrom("", '"', "',", '" ,', ",\n"))
  .map(([[value, fanged], before, after]) => [value, `${before}${fanged}${after}`] as const);

describe("parity with the backend (parity_vectors.json)", () => {
  it.each(parity.cases.map((c) => [JSON.stringify(c.text).slice(0, 60), c] as const))(
    "reads %s as the backend does",
    (_name, c) => {
      const got = classify(c.text, { before: c.before, header: c.header, known: c.known });

      expect(cleanSelection(c.text)).toBe(c.clean);
      expect(shape(c.clean)).toBe(c.shape);
      expect(keywordToken(c.before ?? "")).toBe(c.token);
      expect(got.map((x) => [`${x.type}.${x.subtype}`, x.score, x.value])).toEqual(c.candidates);
      expect(parity.normalize_types.map((t) => normalize(t, c.text))).toEqual(c.normalized.map((v) => v ?? c.clean));
      expect(invalidValue("ip", c.text)).toBe(c.ip_problem);
    },
  );
});

describe("classifier properties", () => {
  it("ranks any selection best first, each value normalized for its type", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          text,
          wrapped.map(([, w]) => w),
        ),
        (selection) => {
          const got = classify(selection, { known: { web01: ["host"] } });

          expect(got.map((c) => c.score)).toEqual(got.map((c) => c.score).sort((a, b) => b - a));
          expect(got.every((c) => c.value === normalize(c.type, selection))).toBe(true);
        },
      ),
      SETTINGS,
    );
  });

  it("keeps a type's scores when ranking only that type", () => {
    fc.assert(
      fc.property(text, typeKeys, (selection, type) => {
        expect(classify(selection, { onlyType: type })).toEqual(classify(selection).filter((c) => c.type === type));
      }),
      SETTINGS,
    );
  });

  it("indexes every value the workspace knows, whatever the value", () => {
    const items = fc.array(fc.tuple(typeKeys, fc.option(fc.constantFrom("ipv4", "fqdn")), text), { maxLength: 6 });
    fc.assert(
      fc.property(items, (rows) => {
        const known = knownIndex(rows);

        expect(rows.every(([t, st, v]) => known[v.toLowerCase()]?.includes(st ? `${t}.${st}` : t))).toBe(true);
        expect(Object.keys(known).sort()).toEqual([...new Set(rows.map(([, , v]) => v.toLowerCase()))].sort());
      }),
      SETTINGS,
    );
  });
});

describe("normalization properties", () => {
  it("changes nothing when normalizing a normalized value", () => {
    fc.assert(
      fc.property(
        typeKeys,
        fc.oneof(
          text,
          wrapped.map(([, w]) => w),
        ),
        (type, value) => {
          const once = normalize(type, value);

          expect(normalize(type, once)).toBe(once);
        },
      ),
      SETTINGS,
    );
  });

  it("undoes defanging", () => {
    fc.assert(
      fc.property(defanged, ([value, fanged]) => {
        expect(refang(fanged)).toBe(value);
      }),
      SETTINGS,
    );
  });

  it("stores a defanged, quoted value as the plain value", () => {
    fc.assert(
      fc.property(typeKeys, wrapped, (type, [value, selected]) => {
        expect(normalize(type, selected)).toBe(normalize(type, value));
      }),
      SETTINGS,
    );
  });
});

describe("defects these properties found", () => {
  it.each(["constructor", "__proto__", "Constructor"])(
    "doesn't look %j up among the properties every object has (regression)",
    (selection) => {
      expect(() => classify(selection, { known: { web01: ["host"] } })).not.toThrow();
      expect(knownIndex([["user", null, selection]])[selection.toLowerCase()]).toEqual(["user"]);
    },
  );

  it.each([
    ["\ufeffevil.com", "\ufeffevil.com"],
    ["evil.com\x1c", "evil.com"],
    ["\x85evil.com", "evil.com"],
    ['" "evil.com', "evil.com"],
    ["evil[[.]]com", "evil.com"],
    ['"hxxps://evil[.]com/a"', "https://evil.com/a"],
  ])("cleans %j to %j as the server does (regression)", (selection, cleaned) => {
    expect(cleanSelection(selection)).toBe(cleaned);
    expect(cleanSelection(cleaned)).toBe(cleaned);
  });

  it.each([
    ["a U+001C between a command and its arguments", "powershell\x1c-nop -w hidden", "powershell -nop -w hidden"],
    ["a U+0085 after a field name", "ja3=\x85", "ja3= "],
  ])("reads %s as a space, as the server does (regression)", (_name, odd, plain) => {
    expect(classify(odd)[0]?.score).toBe(classify(plain)[0]?.score);
    expect(keywordToken(odd)).toBe(keywordToken(plain));
  });

  it("gives a file name with a dotted capital I its extension's bonus, as the server does (regression)", () => {
    expect(classify("İnvoice.docm")[0]?.score).toBe(classify("Invoice.docm")[0]?.score);
  });

  it.each([
    ["an email subject of 200 emoji", "😀".repeat(200), "email_subject.subject"],
    ["a user agent of 260 emoji", "Mozilla/5.0 " + "😀".repeat(260), "user_agent.ua"],
  ])("counts characters, not UTF-16 units, in %s, as the server does (regression)", (_name, selection, top) => {
    const first = classify(selection)[0];

    expect(first && `${first.type}.${first.subtype}`).toBe(top);
  });

  it.each([
    ["HTTPS://Evil.COM?Q=A", "https://evil.com?Q=A"],
    ["http://EVIL.com#Frag", "http://evil.com#Frag"],
    ["HTTP://User:Pw@Evil.COM:8080/X", "http://User:Pw@evil.com:8080/X"],
    ["HTTP://A.COM/x\ry", "http://a.com/x\ry"],
  ])("lower-cases only the scheme and host of %j (regression)", (value, stored) => {
    expect(normalize("url", value)).toBe(stored);
  });

  it.each([
    ["::1:2:3:4:5:6:7", "0:1:2:3:4:5:6:7"],
    ["1:2:3:4:5:6:7::", "1:2:3:4:5:6:7:0"],
    ["2001:DB8::/32", "2001:db8::/32"],
    ["2001:db8::1/64", "2001:db8::/64"],
  ])("offers %j as an IPv6 address or range (regression)", (value, stored) => {
    const first = classify(value)[0];

    expect([first?.type, first?.subtype, first?.value]).toEqual(["ip", "ipv6", stored]);
  });
});
