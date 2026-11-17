// Observable values in canonical form, by the taxonomy's `normalize` rule (a port of the same rules in
// backend/bluemeld/observables/taxonomy.py; the golden vectors check both).

const IPV4 = /^(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])(\.(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}$/;
const IPV4_BITS = 32;
const IPV4_OCTETS = 4;
/** The values one octet holds (0–255). */
const OCTET_VALUES = 256;
/** The base of the powers of two that size a prefix's block of addresses. */
const BINARY = 2;
const IPV6_GROUPS = 8;
const IPV6_GROUP = /^[0-9A-Fa-f]{1,4}$/;
const IPV6_GROUP_BITS = 16;
const IPV6_BITS = IPV6_GROUPS * IPV6_GROUP_BITS;
/** A prefix length as Python reads one: ASCII digits only (no sign, no spaces, no exponent). */
const PREFIX = /^[0-9]+$/;
const HEX_RADIX = 16;
/** "::" stands for a run of at least two zero groups, never for one (RFC 5952). */
const MIN_ZERO_RUN = 2;

/** The network of an IPv4 address and prefix: ("10.4.2.5", 24) → "10.4.2.0/24". */
function ipv4Network(addr: string, prefix: number): string {
  const n = addr.split(".").reduce((acc, o) => acc * OCTET_VALUES + Number(o), 0);
  const block = BINARY ** (IPV4_BITS - prefix);
  let net = Math.floor(n / block) * block;
  const octets: number[] = [];
  for (let i = 0; i < IPV4_OCTETS; i++) {
    octets.unshift(net % OCTET_VALUES);
    net = Math.floor(net / OCTET_VALUES);
  }
  return `${octets.join(".")}/${prefix}`;
}

/** The groups of an IPv6 address, with "::" expanded to zeros; null when "::" appears twice or fills nothing. */
function expandIpv6(v: string): string[] | null {
  const [leftText = "", rightText, ...extra] = v.split("::");
  if (extra.length) return null;
  const left = leftText ? leftText.split(":") : [];
  if (rightText === undefined) return left;
  const right = rightText ? rightText.split(":") : [];
  const fill = IPV6_GROUPS - left.length - right.length;
  if (fill < 1) return null;
  return [...left, ...new Array<string>(fill).fill("0"), ...right];
}

/** Where the longest run of "0" groups starts, and how long it is (0 when there is none). */
function longestZeroRun(hex: string[]): { start: number; length: number } {
  let best = { start: -1, length: 0 };
  let i = 0;
  while (i < hex.length) {
    if (hex[i] !== "0") {
      i++;
      continue;
    }
    let j = i;
    while (j < hex.length && hex[j] === "0") j++;
    if (j - i > best.length) best = { start: i, length: j - i };
    i = j;
  }
  return best;
}

/** The eight groups of an IPv6 address as numbers; null if it isn't one. */
function ipv6Groups(v: string): number[] | null {
  if (v.includes(".")) return null;
  const groups = expandIpv6(v);
  if (groups?.length !== IPV6_GROUPS || groups.some((g) => !IPV6_GROUP.test(g))) return null;
  return groups.map((g) => parseInt(g, HEX_RADIX));
}

/** IPv6 groups in their canonical short form, as Python's ipaddress writes them. */
function compressGroups(groups: number[]): string {
  const hex = groups.map((g) => g.toString(HEX_RADIX));
  const run = longestZeroRun(hex);
  if (run.length < MIN_ZERO_RUN) return hex.join(":");
  const head = hex.slice(0, run.start).join(":");
  const tail = hex.slice(run.start + run.length).join(":");
  return `${head}::${tail}`;
}

/** An IPv6 address in its canonical short form, as Python's ipaddress writes it; null if it isn't one. */
function compressIpv6(v: string): string | null {
  const groups = ipv6Groups(v);
  return groups ? compressGroups(groups) : null;
}

/** The network of an IPv6 address and prefix, compressed: ("2001:db8::1", 64) → "2001:db8::/64". */
function ipv6Network(groups: number[], prefix: number): string {
  const network = groups.map((g, i) => {
    const hostBits = Math.min(IPV6_GROUP_BITS, Math.max(0, (i + 1) * IPV6_GROUP_BITS - prefix));
    const block = BINARY ** hostBits;
    return Math.floor(g / block) * block;
  });
  return `${compressGroups(network)}/${prefix}`;
}

/** A range as Python's ip_network(strict=False) writes it, its network; null if it isn't a range. */
function ipNetwork(v: string): string | null {
  const [a = "", p = "", ...extra] = v.split("/");
  if (extra.length || !PREFIX.test(p)) return null;
  const prefix = Number(p);
  if (IPV4.test(a)) return prefix <= IPV4_BITS ? ipv4Network(a, prefix) : null;
  const groups = ipv6Groups(a);
  return groups && prefix <= IPV6_BITS ? ipv6Network(groups, prefix) : null;
}

/**
 * Whether `v` is an IP observable: an IPv4 dotted quad, or IPv6 hex groups (full or compressed), either
 * with an optional prefix length (a CIDR range; host bits allowed). Not: an octet over 255 or with a
 * leading zero, a prefix longer than the address, a netmask, a zone ID (`%eth0`), or IPv4 inside IPv6.
 * The same rule as `is_ip` in backend/bluemeld/observables/validation.py.
 */
export function isValidIp(v: string): boolean {
  if (v.includes("/")) return ipNetwork(v) !== null;
  return IPV4.test(v) || ipv6Groups(v) !== null;
}

/** Whether `v` is a range of IP addresses (an address with a prefix length, `10.4.0.0/24`): it names a
 * subnet, never a system. The same rule as `names_a_range` in backend/bluemeld/environment/systems.py. */
export function isIpRange(v: string): boolean {
  return v.includes("/") && ipNetwork(v) !== null;
}

function normalizeIp(v: string): string {
  if (v.includes("/")) return ipNetwork(v) ?? v.toLowerCase();
  if (IPV4.test(v)) return v;
  return compressIpv6(v) ?? v.toLowerCase();
}

/** "corp\\Alice" → "CORP\\alice": the domain upper case, the account lower case. */
function normalizeUser(v: string): string {
  const i = v.indexOf("\\");
  if (i >= 0) return `${v.slice(0, i).toUpperCase()}\\${v.slice(i + 1).toLowerCase()}`;
  return v.toLowerCase();
}

/** scheme://[user@]host[:port] and the rest. The host ends at the path, the query or the fragment; the
 * user info at the last @ before it. */
const URL_PARTS = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/?#]*@)?([^/?#]+)([\s\S]*)$/;

/** The scheme and host lower case; the user info, path, query and fragment as written. */
function normalizeUrl(v: string): string {
  const m = URL_PARTS.exec(v);
  if (!m) return v;
  const [, scheme = "", user = "", host = "", rest = ""] = m;
  return scheme.toLowerCase() + user + host.toLowerCase() + rest;
}

/** The ways a MAC address is written: in pairs (`00:1A:…`, `00-1A-…`), Cisco's dotted quads
 * (`001A.2B3C.4D5E`), or bare hex (`001A2B3C4D5E`). */
const MAC_FORMS = /^(?:[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}|[0-9A-Fa-f]{4}(?:\.[0-9A-Fa-f]{4}){2}|[0-9A-Fa-f]{12})$/;

/** A MAC address in lower case with colons, however it was written; any other value (which is no MAC)
 * in lower case, with dashes as colons. */
function normalizeMac(v: string): string {
  if (!MAC_FORMS.test(v)) return v.toLowerCase().split("-").join(":");
  const digits = v.replace(/[:.-]/g, "").toLowerCase();
  return (digits.match(/../g) ?? []).join(":");
}

/** The `normalize` rules of the taxonomy's types; a rule not listed here ("trim") keeps the value. */
const NORMALIZERS = new Map<string, (v: string) => string>([
  ["ip", normalizeIp],
  ["domain", (v) => v.toLowerCase().replace(/\.+$/, "")],
  ["host", (v) => (v.includes(".") ? v.toLowerCase().replace(/\.+$/, "") : v.toUpperCase())],
  ["user", normalizeUser],
  ["url", normalizeUrl],
  ["lower", (v) => v.toLowerCase()],
  ["upper", (v) => v.toUpperCase()],
  ["mac", normalizeMac],
]);

/** A cleaned value in the canonical form of a `normalize` rule ("ip", "domain", "user"…), as the backend
 * stores it; "trim" and unknown rules keep the value. */
export function normalizeByRule(rule: string, v: string): string {
  const normalizer = NORMALIZERS.get(rule);
  return normalizer ? normalizer(v) : v;
}
