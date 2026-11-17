import { describe, expect, it } from "vitest";
import { ICONS } from "./deviceIcons";
import {
  appendIcon,
  DEVICE_TYPES,
  deviceByKey,
  deviceOf,
  devicesIn,
  iconSvg,
  inferDevice,
  type DeviceSubject,
} from "./devices";

const blue = (label: string, role = "", kind = "host") => ({ label, role, kind, band: "blue" });

describe("device types", () => {
  it.each(DEVICE_TYPES.map((d) => [d.key, d.icon]))("%s has an icon (%s)", (_key, icon) => {
    expect(ICONS[icon]).toBeTruthy();
  });

  it.each<[DeviceSubject, string]>([
    [blue("FW-01", "Perimeter firewall"), "firewall"],
    [blue("VPN-GW", "VPN gateway"), "vpn"],
    [blue("EDGE-RTR-01", "Internet edge router"), "router"],
    [blue("CORE-SW-01", "Core switch"), "switch"],
    [blue("WAP-FIN-01", "Wireless access point (finance floor)"), "access_point"],
    [blue("DC-01", "Domain controller"), "domain_controller"],
    [blue("MAIL-01", "Mail gateway"), "mail_server"],
    [blue("ESX-01", "VMware host (DMZ web tier)"), "hypervisor"],
    [blue("WEB-01", "Public web server", "vm"), "web_server"],
    [blue("FS-01", "File server (finance share)"), "file_server"],
    [blue("WKS-FIN-07", "Finance workstation (AP lead)"), "workstation"],
    [blue("LB-01", "F5 load balancer"), "load_balancer"],
    [blue("PRX-01", "Squid proxy"), "proxy"],
    [blue("IDS-01", "Network sensor (Zeek)"), "sensor"],
    [blue("SQL-01", "Finance database"), "database"],
    [blue("NAS-01", "Backup storage"), "storage"],
    [blue("PRN-2F", "Floor printer"), "printer"],
    [blue("CAM-LOBBY", "CCTV camera"), "camera"],
    [blue("IPAD-12", "Sales tablet"), "mobile"],
    [blue("LT-044", "Sales laptop"), "laptop"],
    [blue("PLC-3", "Line PLC"), "iot"],
    [blue("K8S-NODE-1", "Kubernetes worker"), "container"],
    [blue("GW-02", "Branch gateway"), "router"],
    [blue("JUMP-01", "Jump host"), "server"],
    [blue("TEAMSRV", "Cobalt Strike team server"), "c2"],
    [{ label: "MAIL-RELAY", role: "" }, "mail_server"],
  ])("infers %j as %s from its role and name", (subject, key) => {
    expect(inferDevice(subject).key).toBe(key);
  });

  it.each<[DeviceSubject, string]>([
    [blue("10.4.3.77"), "host"],
    [blue("APP-7", "", "vm"), "virtual_machine"],
    [blue("svc-17", "", "service"), "application"],
    [blue("c-17", "", "container"), "container"],
    [blue("ND-9", "", "network_device"), "router"],
    [{ label: "unnamed" }, "unknown"],
    [{ label: "", role: "" }, "unknown"],
  ])("falls back on the kind, then the band, for %j: %s", (subject, key) => {
    expect(inferDevice(subject).key).toBe(key);
  });

  it.each<[DeviceSubject, string]>([
    [{ label: "invoice-portal.net", role: "", band: "red", kind: "unknown" }, "adversary"],
    [{ label: "185.220.101.4", role: "C2 server", band: "red", kind: "host" }, "c2"],
    [{ label: "beacon.example.org", role: "Beacon relay", band: "grey", kind: "host" }, "c2"],
    [{ label: "tenant.example.com", role: "Azure tenant", band: "grey", kind: "host" }, "cloud"],
    [{ label: "mail.example.com", role: "", band: "grey", kind: "host" }, "internet"],
    [{ label: "web01.example.com", role: "", band: "red", kind: "host" }, "adversary"],
  ])("reads only the role outside blue space (names there are addresses and domains): %j", (subject, key) => {
    expect(inferDevice(subject).key).toBe(key);
  });

  it("draws a placeholder as unknown whatever its role says", () => {
    expect(inferDevice({ label: "Web server", role: "Mail server", band: "blue", kind: "placeholder" }).key).toBe(
      "unknown",
    );
  });

  it.each([
    ["laptop", "laptop"],
    ["no-such-type", "host"],
    ["", "host"],
    [null, "host"],
  ])("draws a system set to device type %j as %s", (deviceType, key) => {
    expect(deviceOf({ ...blue("10.4.3.77"), device_type: deviceType }).key).toBe(key);
  });

  it.each([
    ["laptop", "Laptop"],
    ["no-such-type", undefined],
    ["", undefined],
    [null, undefined],
    [undefined, undefined],
  ])("looks up the catalog entry for key %j", (key, label) => {
    expect(deviceByKey(key)?.label).toBe(label);
  });
});

describe("the device key", () => {
  it("lists what is drawn, once each, in catalog order", () => {
    const nodes = [blue("FW-01", "Perimeter firewall"), blue("WKS-1", "Workstation"), blue("WKS-2", "Workstation")];

    expect(devicesIn(nodes).map((d) => d.key)).toEqual(["workstation", "firewall"]);
  });

  it("lists nothing for an empty map", () => {
    expect(devicesIn([])).toEqual([]);
  });
});

describe("icons outside React", () => {
  it("appends an icon's shapes to an SVG group", () => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");

    appendIcon(g, "monitor");

    expect([...g.children].map((c) => c.tagName)).toEqual(ICONS.monitor!.map(([tag]) => tag));
    expect(g.firstElementChild).toHaveAttribute("width", "20");
  });

  it("appends the question mark for an icon it doesn't have", () => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");

    appendIcon(g, "no-such-icon");

    expect(g.children).toHaveLength(ICONS["circle-help"]!.length);
  });

  it("writes an icon as an SVG string of the default size, hidden from screen readers", () => {
    const host = document.createElement("div");

    host.innerHTML = iconSvg("monitor");

    const svg = host.querySelector("svg")!;
    expect(svg).toHaveAttribute("width", "14");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg.querySelectorAll("rect, line")).toHaveLength(ICONS.monitor!.length);
  });

  it("writes an icon at the size asked for", () => {
    expect(iconSvg("monitor", 20)).toContain('width="20" height="20"');
  });

  it("writes the question mark for an icon it doesn't have", () => {
    expect(iconSvg("no-such-icon")).toBe(iconSvg("circle-help"));
  });
});
