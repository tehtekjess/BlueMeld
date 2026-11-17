// The COP's closed sets and their labels.

/** The COP's layers, in the order the filters and the release dialog list them. */
export const COP_LAYERS = ["baseline", "red_infra", "actor_ttps"] as const;
export type CopLayer = (typeof COP_LAYERS)[number];

export const LAYER_LABEL: Readonly<Record<CopLayer, string>> = {
  baseline: "Baseline (the defended network)",
  red_infra: "Red infrastructure (vetted IOCs)",
  actor_ttps: "Actor TTPs (accepted reports)",
};

/** Short layer names for table cells; a layer not listed shows as it is. */
export const LAYER_SHORT: Readonly<Record<string, string>> = {
  red_infra: "red infra",
  actor_ttps: "actor TTPs",
};

/** System kinds, "host" first (the default). */
export const SYSTEM_KINDS = ["host", "vm", "container", "network_device", "service", "unknown"] as const;
