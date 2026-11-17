// What the map draws for a system: its device type (set on the system, or inferred from its
// role, name, kind, and band) and that type's icon. Framework-free: the standalone replay uses it.

import { ICONS, type IconNode } from "./deviceIcons";

export type DeviceGroup = "Endpoints" | "Servers" | "Network" | "Outside";

export interface DeviceType {
  key: string;
  label: string;
  icon: keyof typeof ICONS;
  group: DeviceGroup;
}

/** What the map draws when nothing tells it the device. */
const UNKNOWN_DEVICE: DeviceType = { key: "unknown", label: "Unknown", icon: "circle-help", group: "Outside" };

/** Keys match the backend's DEVICE_TYPES. */
export const DEVICE_TYPES: DeviceType[] = [
  { key: "workstation", label: "Workstation", icon: "monitor", group: "Endpoints" },
  { key: "laptop", label: "Laptop", icon: "laptop", group: "Endpoints" },
  { key: "host", label: "Computer", icon: "computer", group: "Endpoints" },
  { key: "mobile", label: "Mobile device", icon: "smartphone", group: "Endpoints" },
  { key: "printer", label: "Printer", icon: "printer", group: "Endpoints" },
  { key: "camera", label: "Camera", icon: "cctv", group: "Endpoints" },
  { key: "iot", label: "IoT / OT device", icon: "cpu", group: "Endpoints" },
  { key: "server", label: "Server", icon: "server", group: "Servers" },
  { key: "domain_controller", label: "Domain controller", icon: "shield-user", group: "Servers" },
  { key: "database", label: "Database", icon: "database", group: "Servers" },
  { key: "mail_server", label: "Mail server", icon: "mail", group: "Servers" },
  { key: "web_server", label: "Web server", icon: "app-window", group: "Servers" },
  { key: "file_server", label: "File server", icon: "folder-open", group: "Servers" },
  { key: "storage", label: "Storage", icon: "hard-drive", group: "Servers" },
  { key: "hypervisor", label: "Hypervisor", icon: "layers", group: "Servers" },
  { key: "virtual_machine", label: "Virtual machine", icon: "box", group: "Servers" },
  { key: "container", label: "Container", icon: "container", group: "Servers" },
  { key: "application", label: "Application", icon: "blocks", group: "Servers" },
  { key: "firewall", label: "Firewall", icon: "brick-wall-fire", group: "Network" },
  { key: "router", label: "Router", icon: "router", group: "Network" },
  { key: "switch", label: "Switch", icon: "arrow-right-left", group: "Network" },
  { key: "access_point", label: "Wireless access point", icon: "wifi", group: "Network" },
  { key: "vpn", label: "VPN gateway", icon: "globe-lock", group: "Network" },
  { key: "load_balancer", label: "Load balancer", icon: "split", group: "Network" },
  { key: "proxy", label: "Proxy", icon: "waypoints", group: "Network" },
  { key: "sensor", label: "IDS / sensor", icon: "radar", group: "Network" },
  { key: "cloud", label: "Cloud service", icon: "cloud", group: "Outside" },
  { key: "internet", label: "Internet host", icon: "globe", group: "Outside" },
  { key: "c2", label: "Command and control", icon: "radio-tower", group: "Outside" },
  { key: "adversary", label: "Adversary infrastructure", icon: "skull", group: "Outside" },
  UNKNOWN_DEVICE,
];

export const DEVICE_GROUPS: DeviceGroup[] = ["Endpoints", "Servers", "Network", "Outside"];

const BY_KEY = new Map(DEVICE_TYPES.map((d) => [d.key, d]));

export function deviceByKey(key: string | null | undefined): DeviceType | undefined {
  return key ? BY_KEY.get(key) : undefined;
}

/** A catalog type by key (every key used below is in the catalog). */
function typeOf(key: string): DeviceType {
  return BY_KEY.get(key) ?? UNKNOWN_DEVICE;
}

// Order matters: specific before general ("VMware host (DMZ web tier)" is a hypervisor, "Mail
// gateway" a mail server, "VPN gateway" a VPN gateway; a bare "gateway" is a router).
const RULES: [string, RegExp][] = [
  ["c2", /\b(c2|cnc|c&c|command[- ]and[- ]control|beacon\w*|implant|cobalt ?strike|team ?server)\b/],
  ["firewall", /\b(firewalls?|fw|ngfw|utm|palo ?alto|fortigate|checkpoint|asa)\b/],
  ["vpn", /\b(vpn|concentrator|remote[- ]access gateway|globalprotect|anyconnect)\b/],
  ["load_balancer", /\b(load[- ]?balancer|lb|f5|big-?ip|haproxy|netscaler)\b/],
  ["proxy", /\b(proxy|squid|web gateway|swg)\b/],
  ["sensor", /\b(ids|ips|nids|sensor|zeek|suricata|snort|network tap)\b/],
  ["access_point", /\b(access point|wap|wireless|wi-?fi|wlan|wlc)\b/], // not "AP": accounts payable
  ["switch", /\b(switch|sw|core-sw|catalyst|nexus)\b/],
  ["router", /\b(router|rtr)\b/],
  ["hypervisor", /\b(hypervisor|esxi?|vmware host|vsphere|vcenter|hyper-v|proxmox|xen)\b/],
  ["domain_controller", /\b(domain controller|dc|active directory|ad ds|ldap|kerberos|kdc)\b/],
  ["mail_server", /\b(mail|e-?mail|exchange|smtp|mx|imap|postfix)\b/],
  ["database", /\b(database|db|sql|mssql|mysql|postgres\w*|oracle|mongo\w*)\b/],
  ["file_server", /\b(file ?server|file ?shares?|fs|smb|cifs|shares?)\b/],
  ["storage", /\b(storage|nas|san|backups?|netapp)\b/],
  ["web_server", /\b(web|www|https?|nginx|apache|iis|website|intranet)\b/],
  ["printer", /\b(printers?|prn|mfp|copier)\b/],
  ["camera", /\b(camera|cctv|nvr|ip cam)\b/],
  ["mobile", /\b(phone|mobile|tablet|ipad|iphone|android)\b/],
  ["laptop", /\b(laptop|notebook|macbook)\b/],
  ["workstation", /\b(workstation|desktop|wks|pc|endpoint|kiosk)\b/],
  ["iot", /\b(iot|ot|plc|hmi|scada|ics)\b/],
  ["cloud", /\b(cloud|aws|azure|gcp|saas|office ?365|m365)\b/],
  ["container", /\b(container|docker|k8s|kubernetes|pod)\b/],
  ["router", /\b(gateway|gw)\b/],
  ["server", /\b(server|srv|jump ?host|bastion)\b/],
];

const KIND_DEFAULT: Record<string, string> = {
  vm: "virtual_machine",
  container: "container",
  network_device: "router",
  service: "application",
  placeholder: "unknown",
};
const BAND_DEFAULT: Record<string, string> = { red: "adversary", grey: "internet", blue: "host" };

export interface DeviceSubject {
  device_type?: string | null;
  kind?: string | null;
  band?: string | null;
  role?: string | null;
  label?: string | null;
}

/** The device the map infers when none is set. Red and grey systems are named after their
 * addresses and domains, so only their role counts. */
export function inferDevice(n: DeviceSubject): DeviceType {
  return matchRules(n) ?? typeOf(KIND_DEFAULT[n.kind || ""] || BAND_DEFAULT[n.band || ""] || "unknown");
}

/** The first rule the role (and, in blue space, the name) matches; placeholders match none. */
function matchRules(n: DeviceSubject): DeviceType | undefined {
  if (n.kind === "placeholder") return undefined;
  const inBlue = n.band === "blue" || !n.band;
  const text = (inBlue ? `${n.role || ""} ${n.label || ""}` : n.role || "").toLowerCase();
  if (!text.trim()) return undefined;
  const rule = RULES.find(([, re]) => re.test(text));
  return rule ? typeOf(rule[0]) : undefined;
}

/** The device type set on the system, or else the one the map infers. */
export function deviceOf(n: DeviceSubject): DeviceType {
  return deviceByKey(n.device_type) ?? inferDevice(n);
}

const SVGNS = "http://www.w3.org/2000/svg";

/** An icon's drawing; the question-mark circle for an icon we don't have (nothing if that is missing too). */
function iconNode(icon: string): IconNode {
  return ICONS[icon] ?? ICONS["circle-help"] ?? [];
}

/** Draw an icon (24x24 stroke drawing) into an SVG group; the group sets size and colour. */
export function appendIcon(parent: Element, icon: string): void {
  for (const [tag, attrs] of iconNode(icon)) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    parent.appendChild(e);
  }
}

/** The same icon as an SVG string (tooltips and other HTML built without React). */
export function iconSvg(icon: string, size = 14): string {
  const body = iconNode(icon)
    .map(
      ([tag, attrs]) =>
        `<${tag} ${Object.entries(attrs)
          .map(([k, v]) => `${k}="${v}"`)
          .join(" ")}/>`,
    )
    .join("");
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** The device types drawn for these nodes, in catalog order (for a legend). */
export function devicesIn(nodes: DeviceSubject[]): DeviceType[] {
  const seen = new Set(nodes.map((n) => deviceOf(n).key));
  return DEVICE_TYPES.filter((d) => seen.has(d.key));
}
