// What a system can be, and the observable types that can name one.
import { classify } from "@shared/observables/classify";
import { identifiesSystem } from "@shared/observables/labels";

/** System kinds, in the order the kind menus list them (the backend's SYSTEM_KINDS). */
export const SYSTEM_KINDS = ["host", "vm", "container", "network_device", "service", "unknown"] as const;

/** A system kind's display name. */
export const SYSTEM_KIND_LABEL: Record<string, string> = {
  host: "Host",
  vm: "Virtual machine",
  container: "Container",
  network_device: "Network device",
  service: "Service",
  unknown: "Unknown",
};

/** Observable types that can name a system, in the order the add-identifier menu lists them. */
export const ID_TYPES = [
  { value: "host", label: "Hostname" },
  { value: "ip", label: "IP address" },
  { value: "domain", label: "Domain" },
  { value: "mac", label: "MAC address" },
];

/** Whether `type` is one of the identifier types a system can be named by. */
export function isIdType(type: string | undefined): type is string {
  return !!type && ID_TYPES.some((t) => t.value === type);
}

/** Best identifier type for a typed value (hostname when nothing matches). */
export function guessIdType(value: string): string {
  const c = classify(value.trim()).find((x) => identifiesSystem(x.type));
  return c?.type || "host";
}
